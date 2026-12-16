import { readFileSync, globSync } from "node:fs";
import { parsers } from "prettier/plugins/acorn";

const launches = new Set([
  "spawn",
  "spawnSync",
  "fork",
  "exec",
  "execSync",
  "execFile",
  "execFileSync",
]);
const rules = new Set(["hidden-process", "identity-pid", "kill-identity"]);
const unwrap = (node) =>
  node?.type === "ChainExpression" ? node.expression : node;
function key(node) {
  const property = node.property ?? node.key;
  return property?.value ?? (!node.computed ? property?.name : undefined);
}
const name = (node) =>
  node?.type === "MemberExpression" ? key(node) : node?.name;

// Only follow known imports, simple aliases and the wrappers used in Harness.
function binding(node, scope) {
  if (!node) return;
  if (node.type === "Identifier") return scope.get(node.name);
  if (node.type === "MemberExpression") {
    const base = binding(node.object, scope);
    if (
      base === "controls" ||
      base === "process" ||
      base === "child" ||
      base === "util"
    )
      return base + "." + key(node);
  }
  if (
    node.type === "CallExpression" &&
    binding(node.callee, scope) === "util.promisify"
  )
    return binding(node.arguments[0], scope);
}

// Include injected defaults such as startClaudeLogin({ spawnFn = spawn } = {}).
function bindPattern(pattern, value, scope) {
  if (!pattern) return;
  switch (pattern.type) {
    case "Identifier":
      scope.set(pattern.name, value);
      break;
    case "AssignmentPattern":
      bindPattern(pattern.left, binding(pattern.right, scope), scope);
      break;
    case "ObjectPattern":
      for (const p of pattern.properties)
        bindPattern(
          p.value ?? p.argument,
          value && value + "." + key(p),
          scope,
        );
      break;
    case "ArrayPattern":
      for (const item of pattern.elements) bindPattern(item, undefined, scope);
      break;
    case "RestElement":
      bindPattern(pattern.argument, undefined, scope);
  }
}

function imported(module) {
  if (/^(node:)?child_process$/.test(module)) return "child";
  if (/^(node:)?util$/.test(module)) return "util";
  if (module.endsWith("/process-identity.mjs")) return "process";
  if (module.endsWith("/command-watch.mjs")) return "watch";
}

function needsHiddenOption(args) {
  // Node allows the argument array to be omitted, and callbacks after options.
  // Leave dynamic options alone when we can't tell what they contain.
  const second = args[1];
  const options =
    second?.type === "ArrayExpression" || args[2]?.type === "ObjectExpression"
      ? args[2]
      : second;
  if (
    !options ||
    ["FunctionExpression", "ArrowFunctionExpression", "Literal"].includes(
      options.type,
    )
  )
    return true;
  if (options.type !== "ObjectExpression") return false;
  const hidden = options.properties.findLast((p) => key(p) === "windowsHide");
  if (hidden) return hidden.value?.value !== true;
  return !options.properties.some(
    (p) => p.type === "SpreadElement" || p.computed,
  );
}

function violation(call, scope, file, source) {
  const callee = unwrap(call.callee);
  let target = binding(callee, scope);
  if (
    file === "src/core/watchers.mjs" &&
    callee.type === "MemberExpression" &&
    callee.object.type === "MemberExpression" &&
    callee.object.object.type === "ThisExpression" &&
    key(callee.object) === "commands"
  )
    target = "controls." + key(callee);
  const [first] = call.arguments;
  const method = target?.split(".")[1];
  if (target?.startsWith("child.") && launches.has(method)) {
    if (!needsHiddenOption(call.arguments)) return;
    return [
      "hidden-process",
      method +
        "() lacks windowsHide: true. Background consoles can interrupt the desktop. Set windowsHide: true in the launch options after any spreads.",
    ];
  }
  const arg = unwrap(first);
  const raw = arg && source.slice(arg.start, arg.end);
  if (target === "process.processIdentity" || target === "controls.identity") {
    if (!arg || arg.type === "ObjectExpression" || name(arg) === "runner") {
      const fix =
        name(arg) === "runner"
          ? raw + "?.pid"
          : "the numeric PID (for example, child.pid)";
      return [
        "identity-pid",
        "Identity lookup needs a PID. A missing PID or runner record can make a live watch appear exited. Pass " +
          fix +
          ".",
      ];
    }
  }
  if (
    target === "process.killIfMatched" ||
    target === "controls.killIfMatched"
  ) {
    const incomplete =
      arg?.type === "ObjectExpression" &&
      !arg.properties.some((p) => p.computed || p.type === "SpreadElement") &&
      !["pid", "createdAt"].every((k) =>
        arg.properties.some((p) => key(p) === k),
      );
    if (!arg || name(arg) === "pid" || arg.type === "Literal" || incomplete) {
      const fix =
        arg?.type === "MemberExpression" &&
        name(arg) === "pid" &&
        name(arg.object) === "runner"
          ? source.slice(arg.object.start, arg.object.end)
          : "the saved runner record with pid and createdAt";
      return [
        "kill-identity",
        "killIfMatched needs the complete identity to guard against PID reuse. Pass " +
          fix +
          ".",
      ];
    }
  }
}

export async function checkSource(file, source) {
  const errors = [];
  const lineAt = (offset) => source.slice(0, offset).split("\n").length;
  function report(node, rule, message) {
    errors.push(
      file +
        ":" +
        lineAt(node.start) +
        ":" +
        (node.start - source.lastIndexOf("\n", node.start - 1)) +
        " [" +
        rule +
        "] " +
        message,
    );
  }
  const tree = await parsers.acorn.parse(source, {});
  const ignores = new Map();
  for (const comment of tree.comments) {
    if (!/^\s*invariant-ignore\b/.test(comment.value)) continue;
    const match = /^\s*invariant-ignore ([\w-]+):\s*(\S.*)$/.exec(
      comment.value,
    );
    if (
      comment.type !== "Line" ||
      !match ||
      !rules.has(match[1]) ||
      source
        .slice(source.lastIndexOf("\n", comment.start - 1) + 1, comment.start)
        .trim()
    ) {
      report(
        comment,
        "exemption",
        "Invalid exemption. Exceptions must be auditable. Put // invariant-ignore <rule>: <reason> on its own line immediately above the call, using a known rule.",
      );
    } else ignores.set(lineAt(comment.start) + 1, { rule: match[1], comment });
  }
  function visit(node, scope) {
    if (
      node.type === "BlockStatement" ||
      node.type === "CatchClause" ||
      node.params
    ) {
      scope = new Map(scope);
      for (const param of node.params ?? [node.param])
        bindPattern(param, undefined, scope);
    }
    if (node.type === "ImportDeclaration") {
      const base = imported(node.source.value);
      if (base)
        for (const spec of node.specifiers) {
          const value = spec.imported ? base + "." + spec.imported.name : base;
          scope.set(
            spec.local.name,
            value === "watch.commandControls" ? "controls" : value,
          );
        }
    }
    if (node.type === "VariableDeclarator")
      bindPattern(node.id, binding(node.init, scope), scope);
    if (node.type === "CallExpression") {
      const problem = violation(node, scope, file, source);
      if (problem) {
        const line = lineAt(node.start);
        if (ignores.get(line)?.rule === problem[0]) ignores.delete(line);
        else report(node, ...problem);
      }
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) {
        for (const item of value) if (item?.type) visit(item, scope);
      } else if (value?.type) visit(value, scope);
    }
  }
  visit(tree, new Map());
  for (const { comment, rule } of ignores.values())
    report(
      comment,
      rule,
      "Unused exemption could hide a future mistake. Remove it or move it directly above the offending call.",
    );
  return errors;
}

if (import.meta.main) {
  const errors = [];
  for (const path of globSync("{src,scripts,test}/**/*.mjs").sort()) {
    const source = readFileSync(path, "utf8");
    if (
      !/child_process|process-identity|command-watch|invariant-ignore/.test(
        source,
      )
    )
      continue;
    try {
      errors.push(...(await checkSource(path.replaceAll("\\", "/"), source)));
    } catch (error) {
      errors.push(
        path +
          " [parse] Cannot verify invariants. Correct the JavaScript syntax and rerun npm run check:invariants. " +
          error.message,
      );
    }
  }
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
  } else console.log("Project invariants passed.");
}

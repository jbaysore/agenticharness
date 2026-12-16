// The failure report's categories. Kept free of imports because the browser
// bundle reads it; failure-mining.mjs pulls in host-only modules.
export const DETECTORS = {
  consult: "Second opinions",
  denials: "Denials",
  "tools-checks": "Failed tools and checks",
  "corrections-stops": "Corrections and stops",
  "interruptions-goals": "Interruptions and Goal trouble",
};

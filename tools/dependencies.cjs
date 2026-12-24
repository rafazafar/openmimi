function publicInterface(feature, entries = ["index"]) {
  const runtime = feature.split("/")[0];
  return {
    name: feature.replace("/", "-") + "-public-interface",
    severity: "error",
    from: { path: "^" + runtime + "/", pathNot: "^" + feature + "/" },
    to: { path: "^" + feature + "/(?!(?:" + entries.join("|") + ")[.]tsx?$)" },
  };
}

module.exports = {
  forbidden: [
    publicInterface("worker/library"),
    publicInterface("worker/notes"),
    publicInterface("worker/recorders"),
    publicInterface("worker/meetings", ["index", "lifecycle", "translations"]),
    publicInterface("src/recorders", ["index", "RecorderPromo"]),
    publicInterface("src/minutes"),
    {
      name: "repositories-independent-of-worker-services",
      severity: "error",
      from: { path: "^worker/repositories/" },
      to: { path: "^worker/" },
    },
    { name: "no-runtime-cycles", severity: "error", from: {}, to: { circular: true } },
    {
      name: "shared-is-independent",
      severity: "error",
      from: { path: "^shared/" },
      to: { path: "^(worker|src|extension|bridge)/" },
    },
    {
      name: "no-server-code-in-clients",
      severity: "error",
      from: { path: "^(src|extension|bridge)/" },
      to: { path: "^worker/" },
    },
    {
      name: "no-client-code-in-worker",
      severity: "error",
      from: { path: "^worker/" },
      to: { path: "^(src|extension|bridge)/" },
    },
    {
      name: "provider-entry-points",
      severity: "error",
      from: { path: "^worker/", pathNot: "^worker/(providers/|ai\\.ts$|providers\\.ts$)" },
      to: { path: "^worker/providers/" },
    },
    {
      name: "meeting-queries-have-no-routes",
      severity: "error",
      from: { path: "^worker/meetings/(read|notes|translations)\\.ts$" },
      to: { path: "^worker/((meetings|notes|library)/(routes|index)|words|index)\\.ts$" },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    exclude: { path: "(^|/)(dist|node_modules)/|\\.d\\.ts$" },
    enhancedResolveOptions: { extensions: [".ts", ".tsx", ".js", ".mjs", ".json"] },
  },
};

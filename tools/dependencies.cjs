module.exports = {
  forbidden: [
    {
      name: "library-public-interface",
      severity: "error",
      from: { path: "^worker/", pathNot: "^worker/library/" },
      to: { path: "^worker/library/(?!index\\.ts$)" },
    },
    {
      name: "minutes-public-interface",
      severity: "error",
      from: { path: "^src/", pathNot: "^src/minutes/" },
      to: { path: "^src/minutes/(?!index\\.tsx$)" },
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
      to: { path: "^worker/(meetings|words|notes|library|index)\\.ts$" },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    exclude: { path: "(^|/)(dist|node_modules)/|\\.d\\.ts$" },
    enhancedResolveOptions: { extensions: [".ts", ".tsx", ".js", ".mjs", ".json"] },
  },
};

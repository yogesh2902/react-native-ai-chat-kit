// Adds the base path used when the web demo is hosted under a sub-path (GitHub Pages).
// Everything else lives in app.json.
module.exports = ({ config }) =>
  process.env.DEMO_BASE_URL ? { ...config, experiments: { ...config.experiments, baseUrl: process.env.DEMO_BASE_URL } } : config;

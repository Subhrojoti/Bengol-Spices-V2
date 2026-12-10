const fs = require("node:fs");
const path = require("node:path");

module.exports = ({ config }) => {
  const file = process.env.GOOGLE_SERVICES_JSON || path.join(__dirname, "google-services.json");
  if (fs.existsSync(file)) return { ...config, android: { ...config.android, googleServicesFile: file } };
  return config;
};

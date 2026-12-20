const { withAppBuildGradle } = require("expo/config-plugins");

// Sign the final APK separately with the filing certificate.
module.exports = (config) =>
  withAppBuildGradle(config, (mod) => {
    const source = mod.modResults.contents;
    const release = /(\n        release \{[^}]*?signingConfig )signingConfigs\.debug/;
    if (/\n        release \{[^}]*?signingConfig null/.test(source)) return mod;
    if (!release.test(source)) {
      throw new Error("Verify Android release signing after Expo template change");
    }
    mod.modResults.contents = source.replace(release, "$1null");
    return mod;
  });

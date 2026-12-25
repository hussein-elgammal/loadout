// Settings for the signed Mac download. Needs a "Developer ID Application" certificate in the keychain, and the name
// of a saved notarytool login in APPLE_KEYCHAIN_PROFILE. No password or key belongs in this file.
const { build } = require('../package.json')

if (!process.env.APPLE_KEYCHAIN_PROFILE) throw new Error('Set APPLE_KEYCHAIN_PROFILE to the name of your saved notarytool login.')

const { identity, ...mac } = build.mac
module.exports = {
  ...build,
  forceCodeSigning: true,
  mac: {
    ...mac,
    hardenedRuntime: true,
    entitlements: 'assets/mac/entitlements.plist',
    entitlementsInherit: 'assets/mac/entitlements.plist',
    notarize: true,
  },
}

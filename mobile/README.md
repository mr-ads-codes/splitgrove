# Splitgrove for Android and iPhone

Both projects use the same Splitgrove accounts, groups, and expense records as [splitgrove.com](https://splitgrove.com/), not the GitHub Pages testing site. The app bundles its interface locally; it does not load a remote website into its main screen. A connection is still needed for the ledger. Email confirmation and password recovery open on the live website. Complete those steps in the browser, then reopen the app and sign in. Join a group by pasting its invitation link or code. Native sharing is available for group invitations and PDF statements.

App ID on both platforms: `io.github.mradscodes.splitgrove`. Start with Node.js 22+ from this `mobile` directory:

```sh
npm ci
npm test
```

## Android Studio

Install Android SDK Platform 36 and Build Tools 36.0.0 in Android Studio if they are not already present. Use the Android Studio bundled JDK or JDK 21. From the `mobile` directory:

```sh
npm run sync:android
npx cap open android
```

Select an emulator or a connected device and run **app**. To build an APK and an unsigned AAB, run `gradlew.bat assembleDebug bundleRelease` in `mobile/android` (Windows Command Prompt), or `./gradlew assembleDebug bundleRelease` on Linux/macOS. Outputs are in `app/build/outputs/`. To prepare a Play upload, use **Build → Generate Signed App Bundle / APK → Android App Bundle** with the publisher-owned Play upload key. Do not commit the key or its password. See [the Android release checklist](play/README.md).

## Xcode

On a Mac with Xcode 26+ (use the current Xcode for App Store submission):

```sh
npm run sync:ios
npx cap open ios
```

The project uses Swift Package Manager. Choose an iPhone simulator to run it, or select an Apple Developer team under **Signing & Capabilities** before testing on a physical device or archiving for TestFlight. The project does not include signing credentials.

## Before public release

- Test sign-in by email and username, email confirmation and reset, joining, sharing a PDF, display-name editing, and sign-out on real Android and iOS devices.
- The app includes an account-deletion request by email. Before distributing it, confirm the publisher's deletion and retention procedure for verified requests and publish the reviewed account-deletion and privacy pages at the live domain. No automatic deletion is included; leaving a group does not delete the account.
- Publish the privacy policy and support contact, complete Play Data safety and App Store privacy details, and prepare screenshots and review access using a dedicated demonstration group (never a real ledger).
- Have the publisher enroll in Play Console and Apple Developer, keep the upload keys in their own accounts, and distribute through Play testing and TestFlight before submitting publicly. A new personal Play Console account may require a 14-day closed test.

Store references: [Google Play target API](https://support.google.com/googleplay/android-developer/answer/11926878), [Play account deletion](https://support.google.com/googleplay/android-developer/answer/13327111), [Play closed testing](https://support.google.com/googleplay/android-developer/answer/14151465), [Apple account deletion](https://developer.apple.com/support/offering-account-deletion-in-your-app/), [App Store submission](https://developer.apple.com/app-store/submitting/).

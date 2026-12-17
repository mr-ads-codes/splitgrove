# Splitgrove · Google Play release

Package `io.github.mradscodes.splitgrove` · version `1.0.0` (`versionCode 2`) · target SDK 36 · minimum SDK 24. Use the existing package ID if the first Play Console app already exists; never create a competing listing for the same app. No ads, purchases, or subscriptions are enabled in this build. This is a local Android app with a bundled UI and native sharing, connected to the live Splitgrove service. It does not transfer money; settlement records track payments made outside the app.

## Internal testing first

1. Run `npm ci` and `npm run sync:android` from `mobile/`. Test with Android Studio on an emulator, a real Android phone and, if available, a tablet. The release bundle must be signed using the publisher's upload key; don't distribute a debug-signed APK as a store release. Keep the key and passwords on the publisher's device, out of Git and chat.
2. In Play Console, open the existing Splitgrove listing or create a free app if one does not already exist, configure Play App Signing, and upload the signed AAB to **Internal testing**. Don't begin a public rollout from this checklist.
3. Use dedicated, verified accounts and synthetic groups on the live service for Android smoke testing and reviewer access. Do not share actual group data. The GitHub Pages test logins cannot sign in to this Android build.
4. Validate email and username login, signup confirmation and password reset through `splitgrove.com`, group invitation sharing and accepting, expenses, balances and settlements, PDF sharing, dark/light mode, inactivity logout and recovery from an interrupted network connection. Use the supplied Play Console testing track if your account requires it: new personal accounts subject to the testing requirement need at least 12 opted-in testers for 14 continuous days on a closed track before requesting production access.

## Public-release gates

- Review the drafts in `web/`. Confirm the legal publisher name, provider disclosures and actual retention rules. Publish the reviewed privacy page, deletion page and stylesheet at `https://splitgrove.com/privacy.html`, `https://splitgrove.com/account-deletion.html` and `https://splitgrove.com/account-pages.css`. The account-deletion page must work without signing in. Confirmation and password recovery also need their production redirect URLs enabled in Supabase.
- Test the deletion request using the support mailbox shown in the app. Agree on an operator procedure to verify account ownership, delete the applicable account and associated user data, and handle shared records that belong to other users. Document any justified retained data and retention period before submission. Do not delete a shared ledger, or leave a former user identifiable in retained data by default. The request entry is manual; it does not delete database rows.
- Add a dedicated reviewer login and demo ledger to the restricted-access declaration. Complete privacy and Data safety, ads, target audience, content rating and required Financial features declarations based on the shipping app. Upload actual screenshots from the tested build, the icon and feature graphic. Only then seek production approval.

## Listing draft

**Name:** Splitgrove

**Short description:** Split shared expenses, track balances, and log settlements together.

**Description:** Splitgrove keeps shared expenses in one place. Create a group for your flatmates, classmates or trip companions, then invite them to join. Record who paid, choose who shares each expense, and see what each person owes. Browse your expense history, share PDF statements and log settlements after paying outside the app. Your groups stay in sync between the Android app and splitgrove.com.

**First release notes:** Create and join groups, split expenses, track balances, record settlements and share PDF statements. Includes light and dark themes.

**Google references:** [Prepare a release](https://support.google.com/googleplay/android-developer/answer/9859348) · [Account deletion](https://support.google.com/googleplay/android-developer/answer/13327111) · [New personal account testing](https://support.google.com/googleplay/android-developer/answer/14151465) · [App content and reviewer access](https://support.google.com/googleplay/android-developer/answer/9859455).

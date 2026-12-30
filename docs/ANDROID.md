# Finance Atlas for Android

The Android app packages the existing Finance Atlas interface for Android 8 or newer. It uses web assets bundled in the APK and stores the workspace in its own encrypted vault. Check **Settings → Security & data** for backup options. Cloud sync depends on the release configuration. Keep separate encrypted ledger and device library backups before changing devices.

## Review transaction messages

1. Share a bank SMS as text from your messaging app. In Finance Atlas, open **Add → Messages → Load shared message**. You can also paste an alert into this screen.
2. Select **Review transaction**. Check the amount, date, type, payment mode and account, then record it. The app can suggest a unique account using the last four digits configured in Accounts. Review transfers and repayments explicitly.
3. The **Inbox edition** also offers **Scan recent bank SMS**. The scan uses the last 30 days and looks for recognized Indian bank sender IDs. It requires explicit consent, `READ_SMS`, and an installer that enables this restricted permission. Share and paste work with permission denied. The ordinary APK declares zero SMS permissions.

The app excludes OTPs, pending and failed messages, and reminders. It keeps raw message contents in memory while parsing. A successful save stores the confirmed transaction and a replay fingerprint in the encrypted vault. The scan runs only when requested.

## Build and verify APKs

1. Install JDK 17 or newer, Android SDK platform 36 and build tools 36.0.0. Set `JAVA_HOME` and `ANDROID_HOME`. For an unpacked SDK set `ATLAS_ANDROID_PLATFORM_JAR` and `ATLAS_ANDROID_BUILD_TOOLS` instead.
2. Clear `NEXT_PUBLIC_ATLAS_*` and `ATLAS_HOSTING_SITE_ID` for the Android export, then run `npm run build`. Pass the build directory as the optional argument to `npm run android:build -- <web-build-directory>`.
3. Provide `ATLAS_ANDROID_KEYSTORE` and `ATLAS_ANDROID_STORE_PASSWORD` from local secure storage. `ATLAS_ANDROID_KEY_ALIAS` defaults to `finance-atlas`. Keep the key backed up securely so later APKs can update existing installs. The public download contains only the signed APK. Set `ATLAS_ANDROID_VERSION_CODE` to a larger integer for every distributed update.
4. Run `npm run android:build`. The build verifies both signatures and lists manifest permissions. Test install and upgrade, sharing while open/locked, SMS denial, transaction editing, replay handling, and encrypted backup and restore on a physical device. Verify Google sign-in and automatic sync separately for any cloud-enabled release.

Google Play separately reviews restricted SMS permissions, including the SMS-based money management exception. Use the share-only edition as the starting point for a Play release. [Google Play SMS and Call Log policy](https://support.google.com/googleplay/android-developer/answer/10208820) · [Android READ_SMS permission reference](https://developer.android.com/reference/android/Manifest.permission#READ_SMS)

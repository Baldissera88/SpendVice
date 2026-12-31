# Setting up "Sign in with Google" for sync

This is for the owner of SpendVice. It is done once. It costs nothing: you do not need to add a payment card, and if a page asks you to start a paid or free trial, you can skip it.

The menu names in Google Cloud Console change now and then, and the steps below are written without having the live pages at hand. Where a name is different, look for the thing described. The search box at the top of the Console finds most pages.

## What you need

- A Google account you will keep. It owns the setup, and its address is shown to people as the support address unless you choose another.
- A public web page for the app and one for the privacy policy (`docs/index.html` and `docs/privacy.html` of this repository).
- For the computer edition: an address of its own to publish it on (see below).

**First, turn on two-step sign-in** on your Google account and on your GitHub account (and for every member of a GitHub organisation). Whoever can push to the repository that publishes the web edition controls the page that people type their sync passphrase into.

## What works before you are done

| Done | What works |
| --- | --- |
| Nothing | Everything in SpendVice except sync. On a phone, "Sign in with Google" fails with a message. On a computer, Sync says that sign-in is not set up for this address |
| Steps 1 to 4 | Sync between phones that have the APK from GitHub (for the accounts you add as test users) |
| Step 5 | The same for the app installed from Google Play |
| Steps 6 and 7 | The computer edition, and sync between it and the phones |
| Step 8 | Anyone can sign in, not only your test users |

## Before the computer edition: choose its address

**Do not publish the web edition on your personal GitHub Pages address** (`your-user-name.github.io/...`). Everything published under one host name shares the browser's storage: any other page on that address, now or later, could read the data of SpendVice, plant its own code in the app, and see the passphrase as it is typed. No change in the app can prevent that.

Two good choices:

1. **A GitHub organisation used only for SpendVice** (free). Create it, create a repository named `ORG.github.io` in it, put the contents of `web-dist/` (see step 7) in it in a folder `app/`, and turn on GitHub Pages. The address is `https://ORG.github.io/app/`.
2. **A domain of your own**, or a subdomain used only for SpendVice, such as `spendvice.example.com`, pointed at a Pages site that holds only the app. The address is then `https://spendvice.example.com/app/`.

Publish nothing else on that host name. **Choose before anyone stores data there:** what a browser has stored does not move to a new address, and the new address needs a new redirect URI.

Below, `ADDRESS` means the address you chose, with the last slash, for example `https://ORG.github.io/app/`.

The web pages (home page and privacy policy) can stay where they are. The web edition is not among them: it is built into `web-dist/` and is not committed to this repository.

## 1. Create the project and turn on Google Drive

1. Go to <https://console.cloud.google.com> and sign in. Accept the terms if asked.
2. At the top there is a project picker. Open it and choose **New project**. Name it `SpendVice`. Leave organisation and location as they are. Create it.
3. Check that the project picker now says SpendVice. Everything below happens in this project.
4. Search for **Google Drive API**, open it and press **Enable**.

## 2. The consent screen

This is the page Google shows people the first time they sign in. Look for **Google Auth Platform** or **OAuth consent screen** (often under "APIs & Services"). If there is a **Get started** button, press it.

1. **App name:** `SpendVice`.
2. **User support email:** your address.
3. **Audience** (or "User type"): **External**.
4. **Contact information:** your address again. Agree to Google's policy and create.
5. Under **Branding** (or the same form), if asked: the address of your home page, the address of the published `privacy.html`, and their host name as authorised domain. A logo is optional; adding one can mean that Google wants to review the app, so leave it out at first.
6. Under **Data access** (or "Scopes"): **Add or remove scopes**. Find or paste `https://www.googleapis.com/auth/drive.appdata` and add it. It only lets an app use its own hidden folder, and Google lists it as non-sensitive. Add no other scope. Save.
7. Under **Audience**, **Test users**: add your own Google address and those of anyone who will try it now.

## 3. Note the two facts about the Android app

- Package name: `dk.baldissera.spendvice`
- SHA-1 fingerprint of the key that signs the APK on GitHub:
  `E8:86:96:A9:A5:01:B0:4F:CF:00:37:C3:E6:81:01:DF:C9:E7:D3:9D`

## 4. Android client for the GitHub APK

1. Look for **Clients** (under Google Auth Platform) or **Credentials** (under "APIs & Services"). Choose **Create client**, or **Create credentials** and then **OAuth client ID**.
2. **Application type:** Android.
3. **Name:** `SpendVice Android (GitHub)`.
4. **Package name** and **SHA-1:** as in step 3.
5. Create. You get a client ID. **Do nothing with it**: nothing goes into the code. Google recognises the app by the package name and the signature.

**Test:** install the APK on a phone, open SpendVice, **Settings, Sync, Sign in with Google**, choose a test user's account, allow access, and choose a sync passphrase. Changes can take from a few minutes to a few hours to reach Google's servers.

## 5. Android client for Google Play (when the app is in Play)

Google Play signs the app again with its own key, so it needs a second client.

1. In **Play Console**, open the app and look for **App integrity** (often under "Test and release" or "Setup"), then the **App signing** part.
2. Copy the **SHA-1** of the **app signing key certificate** (not the upload key).
3. Back in Google Cloud, make another **Android** client: name `SpendVice Android (Play)`, the same package name, this SHA-1.

**Test:** install from Play's internal testing and sign in.

## 6. Web client for the computer edition

1. **Create client** again, **Application type:** Web application.
2. **Name:** `SpendVice web`.
3. Under **Authorised redirect URIs**, add exactly, with the last slash:
   `ADDRESS`
4. "Authorised JavaScript origins" can be left empty. If the page insists, add the start of ADDRESS, up to the host name, such as `https://ORG.github.io`.
5. Create. Copy the **client ID**: a long text ending in `.apps.googleusercontent.com`. The page may also show a client secret: the app does not use it. Do not put the secret anywhere in the repository.

## 7. Put the web client ID and the address into the app

1. In `www/js/config.js`, put both between the quotes:
   `export const GOOGLE_WEB_CLIENT_ID = '1234567890-abc.apps.googleusercontent.com';`
   `export const WEB_APP_URL = 'https://ORG.github.io/app/';`
   (both made up; use yours). `WEB_APP_URL` must be exactly the redirect URI of step 6, with the last slash. While it is empty, no computer can sign in.
2. Commit and push `config.js`. Then run `npm run build:web`, which writes the web edition to `web-dist/`.
3. Copy the contents of `web-dist/` to the repository or host that serves ADDRESS (for a GitHub organisation: the `ORG.github.io` repository, in a folder `app/`), and publish it there. Do steps 2 and 3 again after each release. Wait a few minutes for GitHub Pages.

Neither value is secret.

**Test:** open ADDRESS on a computer, go to **Settings, Sync, Sign in with Google**, and enter the same passphrase as on the phone. Your purchases should appear. Add one on the computer, press **Sync now** on both, and check that it reaches the phone.

## 8. Open it to everyone

While the publishing status is **Testing**, only your test users can sign in, and Google may end their sign-in after about a week, so that they have to sign in again.

1. Under **Audience**, press **Publish app** (move to "In production") and confirm.
2. If Google asks for **verification**, or people see **"Google hasn't verified this app"**, follow what the page lists. For this scope it is normally the lighter "brand" check: that you own the domain, and that the home page and privacy policy are public and describe the app. Domain ownership is proved in [Google Search Console](https://search.google.com/search-console), usually by adding the verification file or tag it gives you to the site. The home page to verify may have to be the root of the domain: with an organisation or a domain of your own you control that root.
3. Until the check is done, the warning screen may still appear. For yourself and testers: press **Advanced** and then **Go to SpendVice**. Do not ask strangers to do that; finish the verification first.

## If something does not work

| What you see | Likely reason |
| --- | --- |
| On the phone: sign-in is not set up, or it fails at once after choosing the account | The package name or SHA-1 of the Android client is not that of the installed APK, or the change has not reached Google yet |
| "Access blocked" or "has not completed the verification process" | The account is not a test user and the app is not published |
| On the computer: `redirect_uri_mismatch` | The redirect URI differs, for example a missing last slash |
| On the computer: "Sign-in is not set up for this address yet" | The client ID or `WEB_APP_URL` is empty, the page is open at another address than `WEB_APP_URL`, or the newly built `web-dist/` was not published |
| Sync says it did not work right after signing in | The Google Drive API is not enabled in this project |
| "Sync needs Google Play services" | The phone has none |

## Later

- A new signing key, a new package name or a new web address each need a new or changed client.
- **Choosing the account:** on a phone, "Sign in with Google" opens Android's account chooser. "Use another account" also removes SpendVice's permission for the account before, when a different one is picked. On a computer Google's own page asks which account.
- Removing an account's permission may also sign SpendVice out on that account's other devices. Turning sync off does not remove the permission; after deleting the synced copies the app offers to remove it, and on a computer shows Google's page for doing so.
- A person can remove SpendVice's access at <https://myaccount.google.com/permissions>, and its hidden data in Google Drive on a computer under **Settings, Manage apps**.

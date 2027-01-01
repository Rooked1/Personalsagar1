# Turning on sharing

Sharing uses a free Firebase project that you own. One person does this once, ideally on a computer.
Names of buttons may differ slightly, as Google changes this site from time to time.

## 1. Create the project
1. Go to https://console.firebase.google.com and sign in with a Google account.
2. Create a project. Any name will do. You can say no to Google Analytics and to Gemini.
3. Stay on the free **Spark** plan. No card is needed.

## 2. Add the two logins
1. Open **Authentication → Get started**, choose **Email/Password**, switch on the first option and save.
2. Open the **Users** tab and choose **Add user**. Add one for each of you, each with a strong password you don't use elsewhere.
3. Each row shows a **User UID**. Keep this page open, you need both UIDs next.

## 3. Create the store and lock it
1. Open **Firestore Database → Create database**. Choose the **Standard** edition if asked, a location near you
   (London is `europe-west2`), and **production mode**.
2. Open the **Rules** tab. Replace everything there with the contents of [firestore.rules](firestore.rules).
3. Swap `FIRST-USER-UID` and `SECOND-USER-UID` for your two UIDs, keeping the quote marks, then **Publish**.

Make the change only in Firebase. The UIDs, emails and passwords do not belong in this repository.

## 4. Connect the app
1. Open **Project settings** (the cog) → **General** → **Your apps**, and choose the web icon `</>`.
2. Give it any name, leave Firebase Hosting off, and register it.
3. Copy the `firebaseConfig = { ... }` block. It is safe to make public.
4. Put it in [config.js](config.js) in place of `null`, then raise the version number as `sw.js` describes.

## 5. On each phone
Open the app, go to **Home → Sharing → Sign in**, and enter your name, email and password.
Then tap any item and turn on **Share**.

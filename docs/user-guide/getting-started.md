> For every member of staff who logs in to GEIMS HIS. Describes the system as of 2026-12-17.

# Getting started

This page covers logging in, your password, two-step login, the "Confirm it is you" box, logging out, automatic logouts, and the messages you may see. Your job's own guide is listed in the [user guide](README.md#who-does-what).

## Before your first login

You need:

- **Your username.** IT tells you. It is usually your first and last name with a dot, for example asha.rao.
- **A one-time password.** IT gives it to you in private when they create your login. It works only until you set your own password.
- **The address of the system** to type in your web browser. IT tells you.
- **IT administrators only:** a smartphone with an authenticator app, such as Google Authenticator, Microsoft Authenticator or FreeOTP. See [Two-step login](#two-step-login).

Your login belongs to you. Do not share your password, your phone's codes or your recovery codes with anyone, including IT. IT never needs your password: they can reset it.

## Logging in

1. Open the system's address in your web browser. The login screen opens: the GEIMS logo at the top, a photo of Graphic Era Hospital, and a box titled "Hospital Information System" with "Staff login" under the title. Under the photo are three reminders: use your own login, ask IT if you have forgotten your password or are locked out, and log out when you leave a shared computer.
2. Type your **Username** and **Password**.
3. Select **Log in**.
4. If you use two-step login, the "Two-step login" screen opens next. Enter the code from your phone (see [Logging in with a code](#logging-in-with-a-code)).

The Home screen opens with "Welcome," and your name, and a list of "Your tasks". If you were trying to reach a particular screen, that screen opens instead.

**On a demonstration copy only:** under the box there is a list titled "Demo logins", marked **Demonstration copy**. It shows the one password every demo login uses, and a table of logins with each one's role. Type in **Find a login** to search by name, username or role. Select **Use** next to a login to fill in the username and password, then select **Log in**. The IT administrator and president logins are not listed, because they need two-step login on a phone. The hospital's own system never shows this list.

The demonstration copy runs on a free server that goes to sleep when nobody has used it for a while. If you open it then, the list shows **Loading the demo logins…** and then **Still waking the server up…** for a minute or two. Wait until the list appears before you select **Log in**. If it says **The demo logins could not be loaded**, select **Try again**.

<!-- screenshot: the login screen with Username, Password and Log in -->

## Your first login: setting your own password

The first time you log in with a one-time password, the system asks you to set your own before you can do anything else.

1. On "Change your password", type the one-time password in **Current password**.
2. Type your new password in **New password**. It must be at least 12 characters, and different from the current one. A short sentence is easiest to remember, for example "my garden has three mango trees".
3. Type it again in **Repeat new password**.
4. Select **Change password**.

If you are an IT administrator, the system then asks you to set up two-step login (next section). Nothing else opens until you have done it.

While you must change your password or set up two-step login, the menu under your name offers only **Log out** and **Log out on every computer**.

## The Home screen and the menu

- **The menu** on the left lists the screens your roles allow, in groups such as "Front office", "OPD", "Admissions", "Pharmacy", "Laboratory", "Radiology", "Billing", "Approvals" and "Administration". The screen you are on is marked in gold. On a narrow screen, open it with the menu button ("Open the menu").
- **Home** shows "Your tasks": a tile for each main task, some with a count, such as requests waiting for you.
- **GEIMS HIS**, at the top left, always takes you back to Home.
- **Your name**, at the top right, opens your menu. It shows "Logged in as", your username, "Your roles", and these items: **My requests**, **Security**, **Change password**, **Log out** and **Log out on every computer**.
- If your job finds patients, a search box sits at the top of every screen: "Find a patient: UHID, mobile, or name + age". Press **Alt+S** to jump to it from anywhere.

If Home says **"No tasks yet"** ("Your login has no screens to work in yet. Ask IT to give you the access your job needs."), your login has no roles that open a screen. Ask IT.

If a screen says **"You do not have access to this screen. Ask IT if you need it."**, your roles do not allow it. This also happens if a link or bookmark points to a screen you no longer have access to.

## Two-step login

Two-step login means that after your password, you also enter a 6-digit code from an app on your phone. Someone who learns your password still cannot log in without your phone.

- **IT administrators must use it.** The system will not let an IT administrator work until it is set up. No other role requires it today (the hospital may decide to require it for more roles).
- **Everyone else may turn it on.** It makes your login much harder to misuse.

### Setting it up

You set it up on the "Set up two-step login" screen. IT administrators are taken there automatically after their first password change. Anyone else opens it from the menu under your name: **Security**, then **Set up two-step login**. If you set it up by choice, the system first asks you to [confirm it is you](#confirm-it-is-you) with your password.

1. **"1. Install an authenticator app"**: install one on your phone if you do not have one (for example Google Authenticator, Microsoft Authenticator or FreeOTP).
2. **"2. Add GEIMS HIS to the app"**: select **Show the QR code**. In the app, choose to add an account and scan the QR code with the phone's camera.
   - If you cannot scan it, choose to enter a setup key in the app and type the key shown on the screen (it is time-based). The account name is your username.
   - Do not share this key or the QR code with anyone.
3. **"3. Enter the code the app shows"**: type the 6-digit code from the app in **6-digit code** and select **Turn on two-step login**.
4. The "Save your recovery codes" box opens (next section).

You have 10 minutes from showing the QR code to entering a code. If it times out, or you want a fresh code, select **Start again with a new QR code**.

If the code is refused ("That code did not work. Check that the phone's clock is right, then enter the newest code from the app."), check that the phone's date and time are set automatically, wait for the next code, and try again.

<!-- screenshot: the Set up two-step login screen with the QR code shown -->

### Recovery codes

When two-step login is turned on, the system shows 10 recovery codes, once. Each code lets you log in once instead of the 6-digit code, for example when your phone is lost or broken.

1. Select **Copy the codes** or **Print the codes**, and keep them somewhere safe, away from the computer (not in a file on a shared PC, not on the phone itself).
2. Tick **I have saved these codes**.
3. Select **Done**. (The box cannot be closed until you tick the box.)

The codes are not shown again. Each code works once. Capital letters, dashes and spaces do not matter when you type one.

To see how many you have left, open **Security** from the menu under your name: it shows "Recovery codes left". To make a new set, select **New recovery codes**, then **Make new codes** in the "Make new recovery codes?" box, and confirm it is you. Your old codes stop working at once, and the new ones are shown once.

<!-- screenshot: the Save your recovery codes box -->

### Logging in with a code

After your password is accepted, the "Two-step login" screen says "Your password was right. Now enter the code from the authenticator app on your phone."

1. Open the authenticator app and find GEIMS HIS.
2. Type the current 6-digit code in **6-digit code**.
3. Select **Verify**.

To use a recovery code instead, select **Use a recovery code instead**, type one of your saved codes in **Recovery code**, and select **Verify**. Cross that code off: it will not work again.

You have 5 minutes and 5 tries. After that the screen says "This login has timed out or had too many wrong codes. Log in again with your password." Select **Log in again**.

### When your phone is lost, broken or replaced

There is no way to move two-step login to a new phone yourself. IT resets it, and you set it up again.

1. Log in with a recovery code, if you still have one, and carry on working.
2. Ask IT to reset your two-step login. They will check that it is really you asking.
3. At your next login, the system asks you to set up two-step login again on your new phone. You get a new set of recovery codes.

If you have no recovery codes left, you cannot log in until IT resets your two-step login.

If you hold IT administrator, HR manager, HR executive or Billing head, the reset needs approval by a second IT administrator, so it can take longer. An IT administrator can never reset their own two-step login: another IT administrator must do it. Keep your recovery codes safe.

If your phone is lost or stolen, tell IT at once, even if you still have recovery codes.

## Changing your password

1. Open the menu under your name and select **Change password**.
2. Type your **Current password**, your **New password** (at least 12 characters) and **Repeat new password**.
3. Select **Change password**.

Every other session of yours, on other computers, is logged out. Forgotten your password? Ask IT to reset it. You get a new one-time password and set your own at the next login.

## Confirm it is you

Before some actions, the system shows a "Confirm it is you" box: "This action needs your password again. Nothing has been changed yet." If you use two-step login, it also asks for the code from your authenticator app (or a recovery code).

1. Type your password in **Your password** (and the code, if asked).
2. Select **Confirm**. The action then goes ahead.

If you select **Cancel**, nothing is done: "Not done: your password was not confirmed."

This proves it is still you at the computer, not someone using a computer you left logged in. After you confirm, the system does not ask again for about 5 minutes.

A wrong password or code here does not log you out, but it counts towards the same limit as wrong passwords at login: 5 wrong tries in 15 minutes lock your login.

Actions that ask you to confirm it is you today:

- IT administrators: creating a login, resetting a password, unlocking, disabling or enabling a login, ending sessions, resetting two-step login, giving or removing a role, approving privileged access.
- HR: revoking a professional registration. Approving (verifying) a registration also asks.
- Approvers: approving a discount, a refund, a formulary change, a lab test setup or an imaging study setup (billing head, medical superintendent, pathologist, radiologist), and verifying a professional registration (HR manager). Approving a price change or a catalogue change does not ask.
- Everyone: making new recovery codes, and setting up two-step login by choice.

<!-- screenshot: the Confirm it is you box -->

## Logging out

- **Log out**: open the menu under your name and select **Log out**. This computer's session ends. Pressing the browser's Back button afterwards shows no patient or other data.
- **Log out on every computer**: in the same menu. Every session you have, on any computer, ends. Use it if you forgot to log out somewhere, or think someone else may be using your login. Changing your password does the same for your other computers.

Closing the browser usually ends the session too, but do not rely on it. Always log out.

## Automatic logouts and shared computers

- **After a period without activity** (30 minutes, unless the hospital has set another time), you are logged out: "You were logged out after a period without activity."
- **After 12 hours**, however busy you are, you must log in again: "Your session reached its maximum length. Please log in again."
- **Shared computers** (counters, nursing stations) have the same timeouts today. Log out every time you leave one. Never let a colleague work under your login: everything you do is recorded with your name.
- If your access is changed while you are logged in (for example a role is removed, your login is disabled, or your staff record is suspended), the change takes effect at once.

## Locked logins and who to call

After 5 wrong passwords or codes within 15 minutes, your login is locked: "Too many failed attempts; try again in 15 minutes or ask IT". The lock lifts by itself after 15 minutes. If you cannot wait, ask IT to unlock it.

Who to call:

| Problem | Ask |
|---|---|
| Forgotten password, locked login, lost phone, no recovery codes | IT |
| A screen you need is missing, or "You do not have access to this screen" | IT |
| Your name, designation, department or professional registration is wrong | HR |
| "Your access has ended. Contact HR or IT if this is wrong." | HR first, then IT |
| A message with "Reference for IT" | IT, quoting the reference |

## Messages you may see

| Message | What it means | What to do |
|---|---|---|
| Username or password is incorrect | One of them is wrong. | Check Caps Lock and try again. After 5 wrong tries the login locks for 15 minutes. |
| Too many failed attempts; try again in 15 minutes or ask IT | Your login is locked. | Wait 15 minutes, or ask IT to unlock it. |
| This login is not active; contact IT | Your login is disabled, or your staff record does not allow access now. | Ask IT. |
| Current password is incorrect | When changing your password, the current one was wrong. | Type your current (or one-time) password again. |
| The two new passwords do not match | The new password and the repeat differ. | Type both again. |
| That code did not work. Enter the newest code from the app (or another recovery code). | The code was wrong, old, or already used. | Wait for the next code in the app and type it. |
| That code did not work. Check that the phone's clock is right, then enter the newest code from the app. | When setting up two-step login, the code was refused. | Set the phone's time to automatic, then try the newest code. |
| This login has timed out or had too many wrong codes. Log in again with your password. | The code step lasts 5 minutes and allows 5 tries. | Select **Log in again**. |
| Setting up two-step login timed out or was not started; start again | More than 10 minutes passed since the QR code was shown. | Select **Start again with a new QR code**. |
| The password is incorrect | In "Confirm it is you", the password was wrong. | Type it again. Wrong tries count towards the lock. |
| Not done: your password was not confirmed. | You cancelled "Confirm it is you". | Nothing changed. Do the action again if you meant to. |
| You were logged out after a period without activity. | Automatic logout. | Log in again. |
| Your session reached its maximum length. Please log in again. | 12 hours have passed. | Log in again. |
| You were logged out on this computer because you logged out everywhere or changed your password. | You (or IT) ended your other sessions. | Log in again. If you did not do it, tell IT. |
| You were logged out. | Your session was ended, for example by IT. | Log in again. If it keeps happening, ask IT. |
| Your access has ended. Contact HR or IT if this is wrong. | Your access was set to end at a certain time, and that time has passed. | Ask HR or IT if this is wrong. |
| Your session has ended. Please log in again. | Your session ended for another reason, for example your staff record was suspended. | Log in again. If you cannot, ask IT. |
| For your safety you were logged out: your session was used from somewhere else. Log in again and tell IT if this keeps happening. | The system saw signs that your session was copied to another computer. | Log in again. Tell IT if it happens again. |
| You do not have access to this screen. Ask IT if you need it. | Your roles do not allow this screen. | Ask IT if your job needs it. |
| You do not have permission for this | Your roles do not allow this action. | Ask IT if your job needs it. |
| You hold this permission only for some units; this needs it hospital-wide | Your role was given for one unit, and this needs it for the whole hospital. | Ask IT. |
| Some fields need attention | Something on the form is missing or wrong. | Look for the red message under each field. |
| This record was changed by someone else; reload and try again | Someone saved a change while you were working. | Reload the page and make your change again. |
| Someone else is working on the same records; try again / Someone else was changing the same records; try again | Two people saved at the same moment. | Try again. |
| Too many requests in a short time; wait before trying again | Too many actions too quickly. | Wait a minute and try again. |
| The system cannot reach its database right now; try again in a minute | A problem on the server. | Wait a minute and try again. If it continues, tell IT. |
| The system was too busy to finish; try again | The server was busy. | Try again. |
| Cannot reach the server. Check the network connection and try again. | Your computer cannot reach the system. | Check the network cable or Wi-Fi, then try again. Tell IT if others have the same problem. |
| The server took too long to answer. Try again; if it keeps happening, tell IT. | The system is slow or the network is poor. | Try again. Tell IT if it continues. |
| Something went wrong; quote the reference number to IT | An error in the system. A "Reference for IT" is shown. | Tell IT the reference. |
| Something went wrong on this screen. Reload the page; if it happens again, tell IT. | An error in the screen itself. | Reload the page. Tell IT if it happens again. |
| This page could not be shown | The screen failed to open. | Select **Try again** or **Reload**. Tell IT if it continues. |

## Keyboard shortcuts everywhere

| Keys | What they do |
|---|---|
| Alt+S | Jump to the patient search box at the top (if your job finds patients) |
| Alt+N | Start a new patient registration (front office) |

Each screen shows its own shortcuts near its buttons, for example "Ctrl+Enter: register".

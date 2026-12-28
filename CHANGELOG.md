# Changelog

What changed in PayHop, newest release first. Each entry says what changed, where you see it, what it means for you and why it was done. Technical notes live in the GitHub release of each version.

## [Unreleased]

## [0.0.9] - 2026-12-29 - Right amounts, offline for real, and bills that stay

### Added

- **Dashboard, bill history.** A long history now opens with the 20 newest bills and a "Show more" button for the next 20. Before, up to 200 bills were drawn at once, which made the page very long on a phone.
- **Dashboard and Payment QR, full lists.** PayHop keeps up to 20 saved payment methods and your last 200 bills. The page now tells you when you reach either limit. With 20 methods saved, "Save to my methods" is grey and says to delete one first. With 200 bills, it says that the next bill replaces the oldest one. Before, you found out about the first limit only after pressing the button, and old bills disappeared without a word.
- **Saved methods and bills, limit on changes.** One account can save or delete 30 times a minute and 300 times an hour. Over that, PayHop says how many seconds to wait and changes nothing. This stops a script from flooding the server.

### Changed

- **Help, Announcements, Contact, Status and Security links.** On a PayHop connected to your own HOP hub, these links in the sidebar and the footer now open the pages of that hub. Before, they always went to hel.ink. Without a connected hub they are not shown. Nothing changes on pay.hel.ink.
- **HOP family list.** On your own hub, the sidebar, the app picker, the home page and the footer list only the apps that hub has, at their own addresses. Before, visitors were sent to the public hel.ink apps.
- **Privacy page.** To ask about your data or have it deleted, the page now sends you to the hub this PayHop is connected to. Before, every PayHop named hel.ink, also one on somebody's own server. The list of what your browser keeps now also names your colours, the announcements you closed and the copy of the app for offline use. PayHop kept these before too; the page did not say so.
- **Home page.** The page now counts nine payment formats, QRIS included. Before, it said eight in one place and six in another. It also says that PayHop shows who gets paid. Before, it promised a name, but a PayPal.me, Cash App or Venmo code shows the user name you typed, and a Solana code without a label shows the shortened address. The note under the download button says the same.
- **Indonesian texts.** PayHop in Indonesian now says "kamu" on every page and button, as the README does. Before, it said "Anda". The terms and the privacy page stay formal.
- **Home page and Payment QR.** Both pages now say that nothing is uploaded unless you save it to your account. Before, they said that nothing is uploaded at all, which is not true for a payment method or bill you save. The README says the same.
- **README and guides.** They now name QRIS, explain how to add an amount to the QRIS code from your bank, and give the commands to install, update and remove PayHop.

### Fixed

- **Downloaded and shared QR pictures.** The name, the amount and the lines under the code are now always on the picture whole. What does not fit on one line goes on the next. Before, an amount from about 10,000 on ran off the left edge, so a picture for 12500.00 USD could read "2500.00 USD". Long names were cut, also in the picture with every code of a split bill. The codes themselves were always right. If you sent such a picture, download it again.
- **Payment QR, more of the right input accepted.** You can paste the link of your PayPal.me, Venmo or Cash App page, also with a slash at the end. UPI IDs may have digits in the bank part, and the long form for an account number works. VietQR takes virtual accounts with letters, and a name of more than 25 letters: the code then carries the start of it and says so. A QRIS whose checksum is in small letters is read. A Solana amount larger than the network can count is refused.
- **Split a bill, names.** Hidden and right-to-left characters are removed from the names of people and items, as they already were from the receiver's name.
- **Signing out.** After you sign out, the Back button no longer shows your dashboard again with your name, saved methods and bills. A dashboard that is open in another tab closes too when you go back to it, and Payment QR and Split a bill in another tab drop your name and saved methods but keep what you typed. Without a connection, the Back button shows no name either.
- **Split a bill, a bill you keep while signed in.** It is now yours alone in a shared browser. When your sign-in runs out by itself, the bill is hidden, the page says so, and it comes back when you sign in again. It is removed when you sign out, here or in HOP ID, and when somebody else signs in. A bill kept without an account stays. If you sign out in another tab, an open bill stays on the page, and the switch goes off until you turn it on again.
- **Dashboard without a connection.** It now says that PayHop does not answer and opens by itself when the connection is back. Before, it showed the page for people without an account, with a button to sign in.
- **French.** The message about a wrong account number now reads correctly.
- **Offline use.** PayHop now really works without a connection after the first visit, also as an installed app: every page opens, and you can make, read and download codes. Before, a mistake in the script that keeps the app's files stopped it in every version so far. With a connection, a new version of PayHop still shows at once. When a connection hangs, the page opens from the kept copy after 4 seconds; before, it stayed white. Nothing about your account is kept for offline use.
- **Payment QR and Split a bill, typed text.** What you type stays when you open another page of PayHop and come back. It also stays when you start typing before the page knows that you are signed in. Before, the form was empty again. It is kept in the open tab only, and a reload clears it.
- **Payment QR, one-time QRIS codes.** The warning about a one-time code from a cashier app now stays when you type an amount. Split a bill shows it too, and the other notes about a code as well, for example that PromptPay holds only a phone number. Before, Split a bill showed none of them.
- **Payment QR, bank accounts in Europe.** IBANs from Albania, Moldova, Montenegro, North Macedonia and Serbia now work. These countries joined SEPA in 2024 and 2025. A correct IBAN from a country outside SEPA now gets a message that says so. Before, both were called wrong. For accounts outside the European Economic Area, PayHop adds that some banks also ask for the bank code.
- **Split a bill on a phone.** Each item now has its name, price and people under each other, so you can read the whole price. Before, 1250000 showed as "125". Names of people who owe money no longer break after every few letters, and amounts have their own line, also in the narrow column on a computer. Nothing runs off the side of the page any more in Spanish, Russian and other languages with longer words, or with a long PayPal.me name, UPI ID or name.
- **Dashboard on a phone.** Both tabs, saved methods and bill history, are now on the screen in every language. Before, the second one was cut off.
- **Split a bill with many people.** The picture with every code now has columns of ten. Before, a browser could refuse to make it when a bill had more than about 25 codes, and nothing happened. A bill kept on your device now comes back with everybody. Before, a reload dropped every person after the 50th and every item after the 200th, which changed the shares.
- **Split a bill, small corrections.** A tax or tip over 999 percent is marked as wrong, and a bill too large to count says so. Before, the page asked you to add a person. "Add" and "Add item" with an empty field point to that field.
- **Dashboard, two tabs open.** Deleting a saved method or bill that you already deleted in another tab can no longer delete the one you saved after it.
- **Keyboard focus on every page.** Buttons, chips and fields now show a solid line around them when you reach them with the keyboard, also in the high contrast mode of your system. Before, buttons had only a faint glow that was hard to see. "Read from a picture" showed nothing at all.
- **Dashboard and Split a bill with a keyboard or a screen reader.** After you delete or remove something, the focus goes to the next row. Before, it went back to the top of the page. Each "Delete" button names what it deletes, and the Payment QR button in the bar has a name on a phone too.
- **File names of downloads.** A Vietnamese name keeps its letters, so "Nguyễn Văn Đức" gives nguyen-van-duc. Names in other alphabets are kept as they are. Before, they became dashes or "code".
- **Search engines and link previews on your own server.** A PayHop on your own server now gives them its own address (the setting PAYHOP_BASE_URL) in every page, in sitemap.xml and in robots.txt. Before, it named pay.hel.ink, so search engines were sent to the public site and a shared link could show that address. A PayHop with a local address, such as localhost or one in your home network, gives no address and has no sitemap. Nothing changes on pay.hel.ink.
- **Payment QR, saved methods.** Picking another saved method now replaces everything about the receiver. Before, a field the new method did not have kept the value of the one before it. After choosing Alice and then Bob, both on Solana, the page could say "This code pays Alice" above Bob's address, and Bob's code could ask for Alice's token, amount and message. The name you typed for saving and the ticked boxes are cleared too. An amount you type before choosing a method stays.
- **Payment QR and Split a bill, sample data.** When you type your own name over the sample, the rest of the sample is emptied. Before, the sample phone number, account number or amount could stay behind and end up in a real code.
- **Payment QR, very long texts.** A name and message that do not fit in a QR code together, for example many emoji, now show "This text is too long for the format". Before, the page kept showing the code from before your last change.
- **Split a bill, who gets the money.** Each code now shows the name and the shortened account it pays. Before, it showed the person chosen under "Who paid", even when the payment details belonged to somebody else. Choosing another person there, or removing the one who paid, now empties the payment details.
- **Dashboard, names to check.** If the same name, token or bank code may have been saved with the wrong account because of the fault above, a line under that method asks you to check it. PayHop cannot tell which one is right, so it changes nothing by itself. Solana bills in the history now show the shortened address next to the name.
- **Saving on a page that was open for a while.** When your sign-in needs refreshing, PayHop now shows a link that does it in a new tab. Come back to the page and everything you typed is still there, ready to save. Before, PayHop asked you to reload the page, which emptied the form. If your saved methods cannot be read, the page says why. Before, it kept showing three dots.
- **Saving a method, long names.** The name of a saved method can have 60 characters in every alphabet. Before, a name in Russian, Japanese or Chinese was refused after about 20 to 30 characters. Bills with a long name and note in these alphabets can be saved too.
- **Split a bill, keeping the bill on this device.** An item whose name you emptied keeps its price after a reload. Before, the item disappeared and the total changed. If you load the example and then change the people or items, your version is kept too.
- **Running PayHop with Docker.** The server can now write to its data folder, and page titles come in all nine languages. Before, a new Docker install stopped at once with "unable to open database file". If yours does, run install.sh again. The image also works with a plain Docker volume now.
- **Running install.sh again on your own server.** It now keeps the port, the database, the hub and the way PayHop runs, unless you give a flag. Before, install.sh --yes on a PayHop that belonged to a hub installed a second hub and connected PayHop to that one, so people could no longer reach their accounts. It also told the hub a wrong port. With Docker, it could start on a new, empty database when you had chosen another data folder. Now it stops and asks when the database is not where it should be, and you can change from Docker to start.sh or back with the same database. A secret with a quote, a backslash or a dollar sign is now read back right. An option without its value gets a clear message, and git ignores the settings, the database and the backups in the folder.
- **First visit on your own server.** PayHop now sends its scripts and styles compressed by itself. Without a web server such as nginx in front, the first page is two fifths smaller, and on a slow phone you can use it about a second sooner.
- **Running install.sh while PayHop runs.** The test at the end now asks the new program, and says that the old one goes on until you start PayHop again. Before, the old program could answer the test, even when the new one did not start. The commands that install.sh and uninstall.sh print now also work for a folder with a space in its name.
- **The scripts for your own server.** install.sh no longer calls an up-to-date hub too old. uninstall.sh finds the systemd service on every system, and update.sh names the files you changed also when there are many. The scripts also work on a system without openssl. Before, they sometimes took a line they had found for an error, or stopped without a word.
- **Removing PayHop with your data.** uninstall.sh --purge now deletes only the files PayHop made: the settings, the database and its copies. It names them first, and also what stays. Before, it deleted the whole folder the database was in, with everything else you kept there.
- **Removing a Docker install.** uninstall.sh now notes where the database is. So a later uninstall.sh --purge can delete it, and a new install finds it. Before, the second run said "data folder not found" and the database stayed.
- **Signing out on your own server.** With a hub at a plain address in your home network, such as http://192.168.1.5:8000, signing out now goes through every app. Before, it stopped at PayHop. A prepared sign-out link can only lead to your hub, the apps it lists and PayHop. Before, with a hub on hub.example.co.uk it could lead to any site ending in co.uk.
- **Database on your own server.** Only the account that runs PayHop, and its group, can read the database file now. Before, every account on the computer could, unless you used the service file from the deploy folder.
- **Installing your own server.** install.sh now says that saving methods and bills stays off until you set PAYHOP_PROFILE_KEY, and how to make the key.
- **Updating or joining a hub on your own server.** update.sh and install.sh now say that there is no database to copy only when that is certain. Before, with a Docker volume of your own, or without PAYHOP_DB in .env, update.sh could look in the wrong place, find nothing and update without a copy. install.sh could join a hub without a copy and without saying so. If the database cannot be found, both now stop and say where they looked.
- **Payment QR, amounts.** A Solana amount with more than 9 decimals now says that SOL allows at most 9. Before, it only said the amount was not valid. A decimal comma such as "1,5" works for Solana too. In the other formats, an amount such as "0.125" is rounded to 0.13 with a notice where it used to be taken for a thousands separator, an amount too small for the currency says so, and currencies without decimals say that they have none. All nine languages.
- **Signing in from the bill history.** If you open the bill history and have to sign in first, you now come back to the bill history. Before, you landed on "Saved payment methods". The "Dashboard" link in the sidebar also goes back to the first tab now.
- **Suspended and reinstated accounts.** A delayed message from the HOP hub can no longer undo a newer one. Before, an account that was suspended and then reinstated could stay locked out of PayHop. Signing in again now puts that right. If the database fails while such a message is handled, the hub sends it again and nothing is lost.
- **Saving a method or a bill.** If the connection drops while you save and you press Save again, the method or bill is stored once. Before, it could end up in your list twice.
- **Updating your own server.** update.sh now stops, with the reason, when it cannot copy the database first, for example because the disk is full. Before, it showed the error and updated anyway, without a copy to go back to. It also checks the copy, and without sqlite3 it copies the newest changes too, which were left out before. The option --no-backup goes on without a copy. Joining a hub with install.sh follows the same rule, and now also copies the database of a Docker install.

## [0.0.8] - 2026-12-27 - QRIS for Indonesia and more ways to split a bill

Payment QR can make QRIS codes in rupiah, and Split a bill gets more payment methods, a QR code for every person and a text you can paste into a chat.

### Added

- **QRIS for Indonesia.** Payment QR has a new QRIS format. Pick a photo or screenshot of the QRIS your bank or wallet gave you (or paste its text), type an amount in rupiah, and PayHop makes a QRIS that already holds that amount, so the payer does not have to type it. The merchant details are copied from your code unchanged; PayHop never makes up a merchant number. A code that is incomplete, mistyped or not a QRIS is refused with a plain explanation. The picture is read inside your browser and never uploaded. QRIS methods can be saved like the other formats.
- **Rupiah first for Indonesian.** When PayHop is in Indonesian, Payment QR starts on QRIS and Split a bill starts in rupiah (IDR), with the example bill in rupiah too. Before, rupiah could be chosen in Split but no payment method could ask for it, so no QR was ever shown.
- **Split a bill, more methods.** QRIS (rupiah), PromptPay (baht) and VietQR (dong) can now be used to collect each person's share, and baht and dong are in the currency list. The method buttons show only the methods that work with the chosen currency.
- **Split a bill, every code at once.** The result now lists a QR code for every person who owes money, each with their name, amount and a button to save it as a picture. Before, you had to press a small "QR" button next to each name and only one code was shown, at the bottom of the page.
- **Split a bill, sharing.** "Copy text for the chat" copies a short message with each person's share (and, for PayPal.me, Cash App, Venmo and UPI, the link each person can tap to pay), ready for WhatsApp or any chat. "All QR codes as one picture" saves one PNG with every person's code, name and amount. On phones, "Share…" opens the share sheet with the text and the picture. Each line in the result also has "Copy amount". Before, the result could not be shared at all.
- **Split a bill, saved methods.** When you are signed in, "Use a saved method" fills in how the payer wants to be paid from your saved payment methods (only the ones that work with the chosen currency). Before, the form always started empty.
- **Split a bill, keep the bill after a reload.** A new switch under the form, "Keep this bill on this device after a reload", keeps the people, items, tax, tip, currency, who paid and the rounding in this browser, so a reload or a closed tab no longer loses a half-finished bill. It is off until you turn it on. Payment details such as account numbers and wallet IDs are never kept, and nothing is sent to PayHop. "Clear the saved bill" empties the form and the saved copy; turning the switch off forgets it too. The privacy page says so.

### Changed

- **Payment QR, "Try with sample data".** The button now fills a sample for the format you picked, for example a PromptPay sample when PromptPay is chosen. Before, it switched you without a word to EU bank transfer (SEPA) with a German example, because that was the only format with a sample. Every sample code is still impossible to pay: the code carries a "SAMPLE-NOT-PAYABLE" line that banking and wallet apps refuse, and the names say "DEMO: do not pay".
- **Payment QR form.** Required fields now carry a red star, with a "Required fields" note under the form. When the form is still empty, the code panel says "Fill in the fields to make your QR code" instead of asking you to fix a highlighted field that was not highlighted. Once you start typing, the field that is missing or wrong turns red right away and the panel names it, for example "Check “Receiver name” to see the code". Before, nothing turned red until you had left the field.
- **Save this method.** A greyed-out "Save to my methods" or "Save this bill to my history" button now says why underneath: the form is not finished yet, or the box above it is not ticked. Before, the buttons were grey with no reason given.
- **Dashboard address.** The dashboard now lives at /dashboard, the same address as in the other HOP apps, so the "Dashboard" menu item, the page title and the address bar match. Old /account links and bookmarks still work and show /dashboard. Signing in from the HOP ID app list now lands on /dashboard directly, without passing through the old address first.
- **Dashboard for visitors.** A visitor who opens the dashboard address now sees what an account adds (saved payment methods and a bill history, both encrypted and deletable), with buttons to sign in, make a payment QR or split a bill. Before, the page showed only a "Sign in" heading with no explanation.
- **Plain words in Split a bill and the footer.** Each person's line now reads "Their items … + their share of tax and tip …" instead of "Items … + extras …", and shows only "Their items …" when there is no tax or tip. "Round others up to" is now "Round what others pay up to the nearest", with "Don't round" instead of "Exact". In the footer, "Interface style: Default / Clean" is now "Page look: Standard / Simple", and pointing at "Simple" explains what it changes. All nine languages.
- **"Part of HEL.ink".** The footer and the sidebar now say "Part of HEL.ink" instead of the old name "Hop Easy Link", and the link goes to the HOP ID hub this PayHop is connected to. Without a connected hub the name is shown without a link.
- **Dashboard tabs.** "Saved payment methods" and "Bill history" are now two tabs, each with its count, instead of two long columns side by side. With a long bill history the page used to be four screens tall on a computer and almost seven on a phone; now it shows one list at a time. The tab is kept in the address (#methods, #history), so a reload or a shared link opens the same one.
- **Split a bill, items.** The name and price of an item can now be changed right in the list. Before, a wrong price meant removing the item and adding it again.
- **Plain field names.** Payment QR fields now say what they are: "Account number (IBAN)", "Bank code (SWIFT/BIC, optional)", "UPI ID (looks like name@bank)", "Bank code (6 digits)", "Your Solana wallet address" and "Token (leave empty to receive SOL)", and the EPC SEPA button reads "EU bank transfer (SEPA)". Error messages for these fields say what to do ("Copy it again from your wallet") instead of naming checksums, bytes or base58. The yellow badge on each code now reads "Check with a small amount first" instead of "Not tested in a wallet yet".
- **Installing on your own server.** The installer now asks whether PayHop should join a HOP hub you already run or install a new HOP hub together with PayHop, and you can pick other apps to add. Installing PayHop on its own (--hub standalone) is no longer offered, and that option now says what to use instead. PayHop registers itself at the hub with php artisan hop:app-add and joins family.list, so there are no tinker lines to type and no hub .env to edit by hand. When an install that used to run on its own joins a hub, the installer first says what changes for signing in and copies the database. Updating keeps a standalone install running and offers to join a hub, and uninstalling takes PayHop off the hub.

### Fixed

- **Split a bill, item nobody shares.** When you remove the only person who shared an item, the result now says to choose who shares the items listed above. Before, it said to add at least one person and one item, even though both were there.
- **Dashboard, deleting.** Deleting a saved method or bill that you already deleted in another tab or on another device now just removes it from the list. Before, the row stayed and the page said "Could not save. Try again.", which never worked. When your sign-in has run out, the dashboard now asks you to reload the page, and a failed delete or a list that would not load says so instead of talking about saving.
- **Split a bill, the last person.** When the bill has only one person, their name no longer shows a remove button. Before, the button was there but did nothing, because a bill always needs the person who paid.
- **Split a bill, example bill.** With "Keep this bill on this device" turned on, the example bill is no longer written to your browser. Before, a reload brought the example back as if it were your own bill, without its sample payment details and without the button to clear it.

## [0.0.7] - 2026-11-16 - A Feedback link to the HOP ID form

### Added
- **Dashboard sidebar.** A "Feedback" link now sits right under "Help" in the links at the bottom of the sidebar. It opens the HOP ID feedback form in a new tab, so what you were doing in PayHop stays as it was. The link tells the form only which PayHop screen you came from and which version you use, never your name, what you typed or any address from your browser. Before, there was no quick way to report a problem or share an idea from inside PayHop.
- **Public pages.** The footer of the public pages has the same "Feedback" link next to "Help", so visitors who are not signed in can use it too. Before, only the Help and Contact pages were offered.
- **Privacy page.** One new sentence says that the Feedback link opens a form on the HOP ID site this app is connected to, that PayHop itself receives nothing from that form, and where to read what the form keeps and for how long. Before, the page did not mention the form. The promise that nothing you type here is sent to our server is unchanged.
- **Languages.** The link and the new sentence are available in all nine languages; in Indonesian the link reads "Masukan".

### Changed
- **Dashboard sidebar.** The links at the bottom now list seven items instead of six: Help, Feedback, Terms, Privacy, Changelog, GitHub, Announcement. The link appears only when the app is connected to a HOP ID site, because the form lives there; a stand-alone installation keeps the six links it had.

## [0.0.6] - 2026-11-14 - The family dashboard frame, colours and language addresses

### Added
- **Dashboard sidebar.** A new "Colours" choice at the bottom of the sidebar lets you pick Classic, Mist or Sand, with a small colour sample for each. Mist and Sand change the accent colour and also give the page, cards and sidebar softer matching backgrounds. Your choice is remembered and written to a cookie shared by the HOP apps, so the other apps can follow it as they get the same choice. Before, the dashboard had one fixed colour. This is a first trial of one look for the whole family, and only the dashboard changes; the public pages stay as they were.
- **Dashboard sidebar.** The links at the bottom now also include GitHub and Announcement, in the same order as in the other HOP apps (Help, Terms, Privacy, Changelog, GitHub, Announcement). Before, the list stopped at Changelog, so the apps did not match.
- **Public pages in every language.** Each public page now has its own address in each of the nine languages, for example the German Payment QR page ends in a language marker, and every page tells search engines about its other languages. A shared link now opens the page in the language it was shared in, and the page can be found in all nine languages. Before, there was one address and the language was chosen only in your browser.

### Changed
- **Dashboard look.** The signed-in pages now have the same frame as the other HOP dashboards: a floating sidebar card with the app name, the menu, the HOP family and the links, and a floating bar above the page with the page name, the Payment QR button, language, theme and your account. Before, PayHop had flat panels that looked different from the other apps. On phones the sidebar opens as a drawer over a dimmed page.
- **Payment QR on phones.** On a phone or tablet the code now appears right under the form, and the "Save this method" card sits below it, folded under its title until you tap it. Before, the code was far down the page, below the save card, and the page was about twice as long. On a wide screen nothing moves.
- **Dashboard announcement.** The announcement card at the top of the dashboard now shows what the site owner publishes for all HOP apps, so one announcement reaches every app. The title opens the full announcement, a closed announcement stays hidden for a week, and a critical notice cannot be closed. When there is nothing to show, or the announcements cannot be reached, no card appears and the dashboard loads as fast as before. Before, the list lived inside PayHop and was always empty.

### Fixed
- **Admin console.** The "sign out everywhere" action offered for a PayHop account now works: it ends that person's sessions here and nothing else. Before, the control center listed the action but PayHop answered that it did not exist, so it did nothing.
- **Payment QR page on narrow phones.** A long button label, such as "Save this bill to my history" in German or French, no longer makes the page wider than the screen; the label wraps onto a second line. Before, the page could be scrolled sideways.

## [0.0.5] - 2026-11-14 - Family menu and a calmer dashboard

### Added
- **Top bar on public pages.** A small grid button now opens a list of the other HOP apps, starting with HOP ID, so you can jump to them without scrolling to the footer. Before, the top bar had no shortcut to the other apps. Once you are signed in, the same list is in the sidebar of your dashboard instead.
- **Dashboard.** An announcement from the site owner can now appear as a card at the top of your dashboard, with a Close button. A closed announcement stays hidden for a week. When there is no announcement, nothing is shown and no empty space is left. This gives every HOP dashboard a place for news.

### Changed
- **Dashboard sidebar.** The line "Part of Hop Easy Link" is now the last line at the bottom of the sidebar, and the sidebar on a phone reaches the bottom of the screen. Before, the line only existed in the public page footer, so it was missing from the dashboard.
- **Logo and Back button.** If you are signed in, the PayHop logo and the Back button on a page that does not exist now take you to your dashboard instead of the public home page. Visitors who are not signed in still go to the home page. People signed in kept landing on the public page and had to find their way back.
- **Terms, Privacy and Changelog.** If you are signed in, these pages now open inside your dashboard, with the sidebar around them, so there is always a way back. Visitors and search engines still see them as public pages.
- **Top bar and home page on phones.** On phones 360 to 390 pixels wide the top bar no longer runs past the right edge in any of the nine languages: on the narrowest screens it shows the logo alone, the language button shows only its globe, and the menus open fully on the screen. The table of payment formats on the home page now scrolls inside its own box instead of making the whole page wider. Reported by the site owner.
- **Changelog page.** The changelog now lists one plain-language entry per release, grouped as added, changed, fixed and so on, with a Technical details link to the full notes. Before, it listed raw code changes, which most people could not read. The page is written from this file and checked by the automatic tests.

## [0.0.4] - 2026-11-14 - Honest 404 pages

### Fixed
- **Addresses PayHop does not have.** A mistyped address now answers "not found" properly instead of showing the app as if the page existed. Search engines and link checkers no longer take such addresses for real pages. Addresses PayHop does own are unchanged.

### Changed
- **Behind the scenes.** The automatic tests now run on Windows too, and a test loads the finished app in a real browser and fails on a blank page or an error. Another test keeps the public pages identical for every visitor language, which is why they can be stored safely by shared caches. Nothing changes on screen.

## [0.0.3] - 2026-11-12 - Sample data and first view

### Added
- **Payment QR and Split a bill.** You can now try the app without any payment details: "Try with sample data" fills the generator and "Load an example bill" fills the bill splitter. A sample is clearly marked "SAMPLE: not a real account. Do not pay." on the code and on the downloaded picture, and the code itself cannot be paid, so nobody can send money to a made-up account by mistake. Only the SEPA euro format has a sample, because it is the only one with an example that belongs to nobody.
- **Theme and language.** Your choice of light or dark and of language is now remembered across the HOP apps, so you do not have to pick it again in each one. It is read before the page appears, so the page does not flash the wrong theme.

### Changed
- **Public pages without JavaScript.** Search engines and readers without scripts now get the real first screen of each page, with the same top bar, heading and look as the app, instead of a hidden block of text.
- **Language.** PayHop now remembers a language only when you pick one, instead of every time a page loads.

## [0.0.2] - 2026-11-12 - Sign-in landing

### Changed
- **Sign in.** Opening PayHop from the HOP ID launcher now lands you on your account page, already signed in, and the Sign in button on any page brings you back to that page. Another account signing in after you sign out sees nothing of yours.

## [0.0.1] - 2026-11-11 - First release

The first release: payment QR codes and a bill splitter that run in your browser, with accounts that can keep payment methods and bills, part of the HOP family.

### Added
- **Payment QR.** Make a payment QR code for PayPal.me, Cash App, Venmo, Solana Pay, UPI, EPC SEPA, PromptPay and VietQR. Who gets paid is shown next to the code and printed under it, and a tick is needed before download, so a wrong code is less likely to be paid. Every format says it has not been tested in a wallet yet, because that is true.
- **Split a bill.** Add who was there, what each item cost and who shared it; taxes and tips are spread by what each person ordered and the shares add up exactly.
- **Account page.** Signed in with your HOP ID, you can keep up to 20 payment methods and the last 200 bills. They are stored encrypted, only when you tick a box for each one, and you can delete one or all at any time. Without that choice nothing is saved.
- **Nine languages and both themes.** English, Chinese, German, Indonesian, Japanese, Portuguese, Spanish, French and Russian, light and dark, with a calm static page for people who prefer reduced motion. It works offline after the first visit.
- **Search engines and privacy.** Each page has its own address for search engines, the signed-in page is kept out of search results, and the privacy and terms pages say plainly what is stored.

### Fixed
- **Downloaded picture.** The receiver name printed on the picture is cut at a whole character, never in the middle of an emoji.

[Unreleased]: https://github.com/navi-crwn/PayHop/compare/v0.0.9...HEAD
[0.0.9]: https://github.com/navi-crwn/PayHop/compare/v0.0.8...v0.0.9
[0.0.8]: https://github.com/navi-crwn/PayHop/compare/v0.0.7...v0.0.8
[0.0.7]: https://github.com/navi-crwn/PayHop/compare/v0.0.6...v0.0.7
[0.0.6]: https://github.com/navi-crwn/PayHop/compare/v0.0.5...v0.0.6
[0.0.5]: https://github.com/navi-crwn/PayHop/compare/v0.0.4...v0.0.5
[0.0.4]: https://github.com/navi-crwn/PayHop/compare/v0.0.3...v0.0.4
[0.0.3]: https://github.com/navi-crwn/PayHop/compare/v0.0.2...v0.0.3
[0.0.2]: https://github.com/navi-crwn/PayHop/compare/v0.0.1...v0.0.2
[0.0.1]: https://github.com/navi-crwn/PayHop/releases/tag/v0.0.1

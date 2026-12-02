# GFTV HelloEvents

events.globalfurry.tv: furmeets and furry conventions, with RSVP and notifications.

Static HTML, CSS and vanilla JavaScript with no build step, plus Node.js serverless functions in
`api/` on Vercel. Data lives in Supabase (the same project as `gftvhello_users`), reached only from
the functions with the service role key. No Supabase Auth, no request signing.

## How it fits together

- **Two kinds of account**, both rows in `gftvevents_accounts` (migrations/002):
  - **Staff**: the shared `gftvhello_users` accounts, read only here. Sign-in always needs a
    second factor; a staff account with none is told to set an authenticator up on gftv.asia
    first, as OneLink GFTV does. The gftv.asia authenticator and shared backup codes work here.
    Passkeys and Telegram can be added here afterwards. Passwords are reset on gftv.asia.
  - **Public**: anyone can sign up at `/signup` (username, display name, email, password, agreeing
    to the Terms of Use and Privacy Policy) to RSVP and get notifications. Passwords are bcrypt,
    cost 12. 2FA is optional: an authenticator app or a passkey switches it on, comes with ten
    backup codes, and then Telegram codes, email codes and backup codes are accepted too. A
    forgotten password is reset at `/reset` in one of four ways: a code sent to the linked
    Telegram chat or to the confirmed email (either plus the second factor when 2FA is on), one
    backup code (when 2FA is on), or a one-time code an admin makes in `/manage` for a member with
    none of these, after checking who they are. A staff code on an account
    with 2FA only sets the password; signing in still needs the second step.
  - **Names**: usernames and display names may not contain words that look like the team (staff,
    official, admin, GFTV, moderator, ...), compared after folding case, spacing, accents,
    look-alike Cyrillic and Greek letters and numbers used as letters. Admins add their own words
    in `/manage`; names that already match are listed there for follow-up, not changed.
- **Who can do what.** Any signed-in account can RSVP. Staff with `is_editor` or `is_admin` (and
  `is_approved`) manage events at `/manage`; only `is_admin` deletes. Roles are re-checked on every
  request. Anything set up on this site lives in `gftvevents_` tables; nothing is written to
  `gftvhello_users`.
- **Sessions** are an HttpOnly, Secure, SameSite=Strict `__Host-` cookie lasting 7 days; only its
  SHA-256 is stored. Cross-site writes are refused by an Origin check plus a JSON-only body.
- **Data minimisation**: every API answer is built field by field in `api/_lib/serialize.js`.
  Drafts and events with a future release time never reach the public; hidden prices and dates
  "to be announced" go out without the stored values; attendees-only addresses and online links go
  only to people going and to editors; staff notes and attendee lists go only to editors, and an
  attendee is a name, a username and staff or not, never an email. Each answer carries only what
  its page shows, plus the ids its buttons need (help desk #18); `tests/response-keys.test.js`
  pins every answer's exact fields, so one can't creep back in. `npm test` checks this.
- **Password reset** gives the same answer for an unknown, suspended or staff-only name, so it
  doesn't reveal which accounts exist; staff are pointed to gftv.asia.
- **Sign-ups have no limit per connection** (migrations/027), so everyone at a meet or con on the
  venue's Wi-Fi can sign up at once. Turnstile and the limit per email address (5 tries an hour)
  stay. The venue sign-up allowances and their tab in `/manage` are gone, and so is their table.
- **ID checks** (migrations/027). An event can require the people going to verify their ID: the
  edit form's **ID verification** tab ticks the ways it accepts, and lists who has verified and who
  has not. Most events require none. A person verifies once, on the account page's Profile tab, and
  it counts for every event accepting that way; someone already going keeps their place. Passing
  sets the account's legal name and date of birth (locked, migrations/024), and a checkmark shows
  by the legal name. One document (or, for HelloID, one face) verifies one account only. An admin
  correcting a verified legal name or date of birth takes the check away.
  - **HelloID** (`api/_lib/helloid.js`, `api/me/helloid.js`, `/helloid`), GFTV's own and the only
    free way, run entirely on Vercel. The person picks the issuing country (the connection's, from
    Vercel's `x-vercel-ip-country`; any country, `js/helloid-documents.js`) and the document,
    photographs it (a card's back too), confirms the name and date of birth a machine-readable zone
    gave (or types them), then follows a challenge on camera: turn left, right, up and down in a
    random order, then hold still while the screen flashes red, green and blue in a random order.
    The server checks, with Human (`@vladmandic/human`, MIT, TensorFlow.js on WebAssembly) and
    Tesseract (`tesseract.js`, Apache 2.0, with `mrz` to parse): one face, the same person in every
    frame, the turns, the face following the flashes, the live face matching the ID, the MRZ's
    check digits, expiry, date of birth and name, the device (a virtual camera or an automated
    browser) and whether the document, face or device already verified another account. All clear:
    approved at once, photos deleted. Otherwise GFTV's admins decide on `/manage`'s **ID reviews**
    tab, seeing the photos and findings; the photos are deleted once decided, and the person is
    told (and can try again). HelloID never declines on its own, except a document already used. An
    approved check keeps a face template (encrypted with `crypto.js encryptSecret`), a keyed hash of
    the document number and of the device. A website cannot read passport chips (NFC), and no web
    check can prove a document genuine. `vercel.json` gives `api/me/helloid.js` 60 s and the model
    files.
  - **Reading the MRZ** (`api/_lib/mrz-read.js`). The zone is found on the photo (straightened,
    cropped to its lines) and read with an MRZ-trained Tesseract model
    (`api/_lib/models/mrz.traineddata.gz`, ISC, `api/_lib/models/README.md`); a passport's second
    line is repaired by what each place may hold and by its check digits. A repaired reading counts
    only when a second picture's reading agrees, and an unclear one goes to the admins
    (`mrz_ambiguous`), as check digits catch only nine wrong readings in ten. On generated passport
    photos it reads about two in three where the first version read one in ten, with no wrong
    number passed as checked: `npm run helloid:mrz-bench` measures it. G and 6, and L and 1, are
    10 apart in a check digit's sum, so the identity hash (`id-checks.js identityHashOf`, all
    providers) folds G into 6 and L into 1; hashes kept before this, of numbers with a G or an L,
    no longer match the same document's new ones.
  - **Asking again before the admins.** When the zone is not read clearly (or not found), the page
    asks for a clearer photo of its side, with tips, twice; then the person may carry on with the
    last photo. The face check waits for a tick that the screen is at full brightness (the colour
    check watches the screen's light on the face). When the face part does not pass (one face,
    the same person, the turns, the flashes), or passes but the face does not match the ID photo
    (asked once: headwear off, glasses off unless the ID photo shows them, a religious head
    covering may stay), `api/me/helloid.js` keeps nothing and asks for it again with advice, up to
    `MAX_FACE_TRIES` goes; the last is decided as always. The earlier goes travel as a signed record
    (a forged or old one counts as none), the decided check keeps how many it took
    (`findings.faceTries`) for ID reviews and the tuning tab, and each retry is audited as
    `helloid.face_retry`.
  - **Tuning HelloID.** Its models are trained already; what is tuned is where its thresholds sit
    and which face model it uses, measured on real checks rather than guessed:
    - **HelloID tuning**, a tab of its own on `/manage` (admins): reads every decided check's
      scores and how it was decided, and the approved face templates (never a photo or a name),
      and suggests the turn, flash, same-person and face match settings, with what each would have
      done so far (`api/_lib/helloid-calibration.js`, `api/manage/helloid.js?tuning=1`). FACE_MATCH
      is only ever raised. Wait for 30 or more approved checks. `npm run helloid:calibrate` prints
      the same locally (with the production `SUPABASE_*` and `TOTP_ENCRYPTION_KEY`), with more
      templates, `--json`, and `--list` for the pairs of accounts whose faces look alike.
    - `npm run helloid:face-models`, then `npm run helloid:bakeoff -- <folder>`: compares FaceRes
      (Human's own, the default) with FaceRes-Deep and MobileFaceNet on a folder of photos of
      consenting people (one folder each, an `id…` photo and selfies; kept off this repository,
      `.gitignore`), and prints the model to use with its thresholds. Another model is used by
      setting `HELLOID_FACE_MODEL`, `HELLOID_FACE_MATCH` and `HELLOID_SAME_PERSON` in Vercel and
      keeping its files in `api/_lib/models/face/` (`npm run helloid:face-models -- --into
      api/_lib/models/face <model>`); without both thresholds HelloID keeps to FaceRes and logs why.
      Face templates record their model, and only the same model's are compared.
  - **Didit and Veriff** (`api/_lib/id-checks.js`), outside providers, paid per check, each on when
    its keys are set (`.env.example`, SETUP.md). The account page sends the person to the
    provider's page, which sends them back through `/api/idcheck/return`; the provider's webhook
    (`/api/idcheck/webhook?provider=`) is checked against its signature. Neither is trusted: both
    only say which check to read again from the provider's API. Only the name, date of birth and a
    keyed hash of the document number are kept.
- **Email codes** (migrations/028, `api/_lib/email.js`, `api/_lib/email-factor.js`). A member
  confirms their email on the account page (a code, or a link opened while signed in). Once 2FA
  is on, an email holding a code and a link is a second step at sign-in, as Telegram is; email
  never turns 2FA on by itself. A confirmed email is also a way to reset a forgotten password
  (plus the second step when 2FA is on), and gets a note when the password is reset. Codes are
  bcrypt and links SHA-256 on the challenge, both expiring after 10 minutes. The link works only
  in the browser that asked for the email (an HttpOnly cookie, `__Host-ghe_email_browser`), so a
  forwarded link or a mail scanner does nothing; opening it only shows a page that then posts it.
  A staff member's confirmation stops holding if their gftv.asia email changes. Sent through
  Resend's free plan (`RESEND_API_KEY`, `EMAIL_FROM`), about 100 a day. The site keeps what Resend
  says about the quota in one row shared with every GFTV project (migrations/032 and 033,
  `api/_lib/email-quota.js`): at 90 used, confirming an
  address and sign-in codes are greyed out until 00:00 UTC, keeping the last 10 for password resets
  (`EMAIL_DAILY_LIMIT`, `EMAIL_RESERVE`; docs/email-verification.md).
- **Check-in** (migrations/027, `/checkin?id=`, `api/manage/checkin.js`). Someone going sees their
  check-in QR code on the event page (signed with `SIGNING_SECRET`, so it cannot be made up, and
  saved on the phone for when there is no connection). Organisers open the check-in page from the
  edit form's **Check-in and entry** tab and scan codes (the browser's BarcodeDetector, or the
  vendored jsQR on Safari and Firefox) or type an RSVP ID or username. The page keeps the attendee
  list on the device until a day after the event, with each code's fingerprint, so it works with no
  connection, and sends what it did when the connection is back. An event can ask for ID to be
  checked at the door too: the page then shows the legal name and date of birth and asks for a tick
  first. **Self check-in**: while on, the page shows a QR code (of the event page with
  `?checkin=`) that changes every 30 seconds, made four hours ahead so it keeps changing offline,
  and taken for 5 minutes; people going scan it with their phone's camera. With no connection on
  their phone, the event page says to show their own QR code instead.
- **Entry QR codes** (migrations/027, `api/_lib/entry-codes.js`). Organisers upload their own codes
  (a cinema's tickets, a venue's pass): one for everyone, or one per person, handed out in RSVP
  order and reassignable by RSVP ID. They pick who gets them (everyone going, or only confirmed
  payments) and when (at once, from some hours before the start, or once checked in). The event page
  shows the person's own, saved on their phone.
- **Privacy page** at `/privacy` (`privacy.html`), in the same shape as the UwU apps' ones, for the
  Google Play listing.
- **Code of Conduct** at `/conduct` (`conduct.html`, English only, like the privacy page): how
  people behave at every event listed here, GFTV's own and other organisers', built on the
  [GFTV Community Rules](https://policy.globalfurry.tv/rules) (cited as "CR 14" and so on) and the
  other policy.globalfurry.tv Standards, plus rules for meeting in person (consent, photos,
  fursuits, the venue), how to report (an organiser, a GFTV admin in Furryland, or email) and the
  CR's warnings, bans and appeals. Linked in every page's footer and in the sign-up agreement. When
  the Community Rules change, check this page and its date.
- **Gallery and cover pictures** (migrations/019). Every event has a gallery on `/manage`: "Add
  pictures" (several at once) or a picture pasted anywhere in the open form (Ctrl+V, Cmd+V on a
  Mac; pasted into a text field along with text, the text is pasted instead) adds pictures, up to
  100. Gallery pictures are never cropped: the browser only shrinks each to at most 2000 px on its
  longer side and compresses it to a WebP of at most 1 MB (`js/gallery-upload.js`), and the server
  checks it really is a still WebP within the limits (at least 320 px on its longer side and 100 on
  its shorter one), re-encodes it (stripping metadata) and stores it in the public-read Supabase
  Storage bucket `gftvevents_covers`, with a row in `gftvevents_event_images`. The event page shows
  them in columns, each in its own shape, under "About this event"; each opens larger in a dialog
  with Previous and Next (`js/event-gallery.js`). A picture is removed with its bin button, which
  asks once more first.
  The cover is cut from a gallery picture: only "Use as cover" on one opens the crop dialog
  (`js/cover-crop.js`), with a frame the shape of the cards' 16:9 thumbnail, starting on the
  middle of the picture, with the strips the wider 21:9 banner on the event page leaves out shaded
  and edged with dashed lines; the editor drags and zooms (slider, wheel, pinch or keyboard) to pick
  the part to show. The browser converts the part kept to a compressed 16:9 WebP (at most 1600 px
  wide and 1 MB), which the server checks and re-encodes the same way and stores as the cover,
  also the cards' thumbnail. The event remembers which gallery picture and crop the cover came
  from (`cover_source_image_id`, `cover_crop`), so that picture is marked "Cover" and "Adjust
  crop" starts from the earlier crop in any later visit. Taking that picture out of the gallery
  keeps the cover and forgets its source. The old cover is deleted when it is replaced; the cover
  and every gallery file are deleted with the event.
- **Pictures come from this site.** Pages never get a Supabase Storage address (a gallery picture
  is served the same way by `api/events/gallery-image.js`, with the same rules): a cover is
  served by `api/events/cover.js` (`/api/events/cover?slug=...&v=<cover name>`), as stored. A
  released event's cover is public and cached by the CDN for a year (a new upload gets a new
  address); an unreleased event's goes only to editors, never cached; anything else is a 404. A
  staff member's profile picture from gftv.asia is served by `api/me/avatar.js`, and only
  fetched when it is in this site's Supabase project. The Content-Security-Policy no longer
  allows images from Supabase at all.
- **Rich text descriptions** (migrations/020). Both descriptions are written in a Word-like editor
  on `/manage` (`js/rich-editor.js`): undo and redo; paragraph style (normal, three heading levels,
  quote); font; size in points; bold, italic, underline, strikethrough, subscript, superscript;
  text colour and highlight, each with "Automatic"; clear formatting; alignment; bullets and
  numbering; indent; links (Ctrl+K); pictures and stickers; tables with row and column tools;
  horizontal lines. Word's and Google Docs' keyboard shortcuts work in every browser (the editor
  runs them itself, so Firefox's Ctrl+B bookmarks and Ctrl+I page info do not take over): Ctrl+B,
  I, U; Ctrl+Shift+X or Alt+Shift+5 strikethrough; Ctrl+, and Ctrl+. subscript and superscript;
  Ctrl+\\ clear formatting; Ctrl+L, E, R, J alignment; Ctrl+Shift+7 and 8 numbering and
  bullets; Ctrl+[ and Ctrl+] indent; Ctrl+Shift+< and > font size; Ctrl+Alt+1, 2, 3 headings and
  Ctrl+Alt+0 normal text; Ctrl+Z, Ctrl+Y or Ctrl+Shift+Z; Ctrl+K (Cmd on a Mac). A plain-text
  description from before (or one sent without the editor) shows its markdown as formatting,
  its web addresses as links and a typed `<br>` as a line break (in pasted text too). After a
  paste with lines in it (a Telegram message's Shift+Enter), a bar under the editor asks whether
  to keep the lines together or make each line its own paragraph; either can be picked until the
  editor types on. Text pasted from Word, Google Docs or a web page keeps its formatting:
  `js/rich-text.js` maps it onto what a description can hold (Word's numbered paragraphs become
  real lists, Google Docs' bold spans become bold, and so on). So a description stays readable
  in dark mode, near-black and near-white text colours and near-white page backgrounds are left
  out (the text follows the theme), and highlighted text gets a colour readable on its highlight;
  colours chosen on purpose are kept. A copy from Discord or Telegram Web keeps its bold,
  italic, underline, strikethrough, code, links, quotes, lists, headings and line breaks but not
  the app's theme (its grey-on-dark colours, font and size), as does light grey on dark grey from
  any dark-themed page; emoji drawn as pictures go in as the emoji (a custom one as its
  `:name:`), and avatars are left out. Plain text with markdown in it (Discord's "Copy Text")
  becomes formatting, and web addresses in pasted text become links (Telegram Desktop copies
  only plain text, a link written out as "text (address)"). Pasted pictures are copied into the event's gallery and land
  where they were: one from another website is fetched by the server
  (`api/_lib/fetch-picture.js`: http(s) only, no private or internal addresses, checked when
  connecting, at most 3 redirects, 15 MB and 12 seconds), one pasted as a file or data by the
  browser; a picture only on the editor's own computer (Word's `file:` pictures) is left out, and
  the editor is told. The server cleans every description with the same rules before it is
  stored (`api/_lib/rich-text.js`, htmlparser2): only that short list of elements, attributes
  and style properties survives, links are http(s), mailto or tel only, and pictures are kept as
  references (`data-gallery-id`, `data-sticker-id`) that become this site's own addresses when a
  page asks; a picture taken out of the gallery disappears from the description with it. Pictures
  and stickers sit in line with the text, as in Word. Clicking a gallery picture in the editor (or
  Enter with one selected) opens a size and crop dialog (`js/picture-crop.js`): its size in the
  description (its own, or small, medium, large or full width: 25, 50, 75 or 100% of the text's
  width, `data-size`), and a frame over the whole picture, moved and resized by mouse, touch or
  keyboard, free or held to a shape (the picture's own, square, 4:3, 3:4, 16:9, 9:16); "Apply
  without a crop" takes the crop off, and undo takes a change back. The size and crop belong to that place in the
  description (`data-crop` is fractions of the picture); the gallery keeps the whole picture, and
  `api/events/gallery-image.js` serves the cropped part for an address carrying the crop. Plain
  text descriptions from before are read as paragraphs. Limits: 20000 characters of text, 100000
  of HTML, 100 pictures per description. The Content-Security-Policy allows inline style
  attributes (`style-src-attr 'unsafe-inline'`, nothing else) for the formatting; pages also
  apply it through the CSS object model for browsers without that directive.
- **Emoji, up to the latest edition** (Emoji 18.0 now). Descriptions keep every emoji as text,
  exactly (skin tones, zero-width-joiner sequences, keycaps, flags, the tag-sequence flags), and
  the editor's toolbar has an emoji picker (`js/emoji-picker.js`): every emoji of Unicode's
  latest edition by group, a search by name, a skin tone, and the ones used lately first,
  remembered in the browser. Everywhere on the site (titles, summaries, cards, every page), readers
  see their own device's emoji; any their device is too old to
  have come from the site's own copy of Google's Noto Color Emoji ("GFTV Emoji",
  `assets/fonts/emoji/`, SIL Open Font License 1.1 in `OFL.txt`), split into slices that load only
  when a page shows an emoji in their range. The font list is the `--emoji-fonts` variable in
  `style.css`, used after the site's font on every element, and kept after any font pasted into a
  description. When
  Unicode publishes a new edition (each September) and Noto has caught up, run
  `node tools/make-emoji.mjs` and bump `sw.js`'s VERSION: it rebuilds `assets/emoji/emoji.json`
  from Unicode's `emoji-test.txt` and the font slices from Google Fonts.
- **Telegram sticker packs** (migrations/020). Anyone who edits events can add Telegram sticker
  packs to their account, from a `t.me/addstickers/<name>` link, in the editor's picture dialog
  or the Sticker packs section of `/account`, and put the stickers in descriptions. The server
  reads the pack with the Bot API (`TELEGRAM_BOT_TOKEN`; the webhook settings are not needed for
  this) and copies each sticker into the private `gftvevents_stickers` bucket
  (`api/_lib/stickers.js`): still stickers as the WebP Telegram keeps them in, video stickers as
  WebM with a still WebP for Safari (which cannot play WebM with transparency). That still is
  Telegram's own small preview at first; the editor's browser (Chrome, Edge or Firefox) then draws
  each video's first frame at full size and sends it back (`js/sticker-packs.js`), whenever the
  packs are loaded. Animated (Lottie) stickers are left out. At most 30 packs per account and
  200 stickers per pack. Stickers are served by `api/stickers/image.js`, public and cached, since
  they are copies of public stickers in public descriptions. Deleting the account deletes its
  sticker files too. To check adding a pack against the real Bot API (everything else in memory,
  nothing written anywhere real), run
  `TELEGRAM_BOT_TOKEN=... node tests/live/telegram-stickers.js [pack link]`. Removing a pack deletes its files,
  and its stickers disappear from descriptions.
- **Managing events** at `/manage`: the event list and the edit form are separate tabs (Event list,
  Manage event). The form saves itself whenever a field is left, a list option picked or a box
  ticked; a pill at the bottom says "Saving…", "All changes saved" or why a change was refused.
  A new event is created once it has a title, both descriptions and a start date. The open event
  is kept in the address (`/manage?slug=...#editor`), so a reload reopens it. The form's sections
  are tabs of their own, stuck under the page header while it scrolls: Basics, When and where,
  Price and RSVP, Meals, and Attendees and notes. When a change is refused, the tab holding the
  field is marked with a dot. The event's Status (Draft, Published, Cancelled) and release time
  are in a Publishing box at the top of Basics, tinted by the status and saying what it means.
  Delete (admins only) asks first, and offers "Set to Cancelled instead", which keeps the event
  and its RSVP list and tells the people going.
- **Event links.** The form's "Event link" field is the event's address (`/e/<link>`), made from
  the title when left blank. A typed link is tidied (lowercase, hyphens) and checked
  (`GET /api/manage/events?checkSlug=`) before it is saved; one another event has is not saved,
  and the form offers to add eight random characters to its end or to edit it again.
- **Ticket tiers** (migrations/008). A paid event can sell tickets in tiers: each has a name, a
  price and benefits (one per line). "Includes everything in" lists every other tier (none for a
  new tier; migrations/022): a sponsor tier can include the attendee pass, and a day pass too,
  not only the tier before it. A tier that would go round in a loop (one that includes this one,
  in turn) cannot be picked, and the server breaks any loop it is sent. The event page either
  lists those benefits again in full (and what the included tier includes in turn) or says
  "Everything in <tier>, plus:". The From and Up to prices then come from the tiers. A hidden
  price hides the tier prices too. Fields in a tier card save when the card is left.
- **One tier per person** (migrations/022, narrowed since). At checkout someone picks one tier
  (a radio choice; the server refuses more with `one_tier_only`). Tickets bought with several
  tiers before keep them, through an upgrade too. Each tier is bought once per person, unless its card ticks "One person
  can buy more than one of this tier", with "Most one person can buy" (2 to 20, blank for 20);
  checkout then asks "How many" for it, and the event page says "One person can buy up to N of
  these." The tiers in one order must share a way to pay, and by link or QR code only when they
  all pay to the same one (`event-rules.js basketOptions`); checkout says so when they do not.
  The volunteer benefit comes off the order's total once. What was bought is kept at checkout
  (`payment_items`), and in words in `payment_tier` ("Attendee, Day pass × 2") for the attendee
  list.
- **A currency per tier.** A tier card's "Currency (optional)" sets the currency it is sold in
  (blank for the event's). Its price shows in it on the event and checkout pages, and its buyers
  pay in it (`payment_currency`). Upgrades are offered only to tiers in the same currency, so
  what was paid can be credited (`upgrade_currency` otherwise). The price range on event cards
  comes from the tiers in the event's own currency ("to be announced" when there are none). A
  volunteer benefit of a set amount is in the event's currency and comes off only tickets in
  it; a percentage comes off any. A donation is in the ticket's currency. No migration: tiers
  are a jsonb list and gain `currency`.
- **People per tier** (migrations/025). Besides the event's own capacity, each tier card can set
  "Most people for this tier" (blank for no limit). Someone holds a tier when their ticket for
  the whole event includes it, however many of it they bought; people coming just for a meal or
  lepak hold none. The event and checkout pages say how many places a tier has left, then "Sold
  out"; a sold-out tier cannot be ticked at checkout, bought (`tier_full`) or upgraded to. The
  database checks the limit as it sells the tier (`gftvevents_rsvp`, `gftvevents_take_tiers`),
  under the event's lock, so two people cannot both take its last place. Lowering a limit
  below the people already holding a tier takes nobody's ticket away.
- **Coming just for a meal** (migrations/007). In the edit form's "Coming just for a meal"
  section an editor ticks breakfast, lunch or dinner, and names up to five more ("High tea"). With
  any on, a signed-in person on the event page picks "The whole event" or "I only want to show
  up for the meal" and ticks one or more of the meals; while going they can change it, and it
  saves at once. Meal-only attendees see what attendees see, but take none of the event's spaces
  ("N going", the capacity and "Full" count only people coming to the whole event, through the
  `gftvevents_full_attendees` view, migrations/009). Instead each meal can have its own number of
  places; the event page shows the places left ("Lunch (6 places left)", "Dinner (full)"), and a
  full event still takes people just for a meal while one has room. The attendee list on
  `/manage` says who is coming for which meals, with a count per meal ("Lunch 3 of 10"). Once
  RSVPs close (migrations/010), nobody new joins, but someone going can still change their
  meals, within each meal's places, or go from the whole event to just meals; not the other way,
  which would take a space. A cancelled or finished event takes no changes. A
  meal the editor stops offering drops out of everyone's choice (kept in the database, so ticking
  it again brings it back); someone left with none counts as coming to the whole event.
- **A meal held somewhere else.** Under each meal offered, "Held somewhere else" opens up to three
  location cards like the ones in "Where" (a Google Maps link fills them in), each labelled as the
  meal's location, the meeting location, or the editor's own label: dinner at a restaurant after
  the meet, with a meeting point to walk over from. They are kept in that meal's entry in
  `meal_options` as `locations` (the same shape as the event's own, migrations/004), so no
  migration is needed; none means the meal is at the event's place, and unticking the box saves
  none. The event page lists them under "Where" after the event's own places, headed with the
  meal's name ("Dinner", "Dinner · Meeting location"). "Show the street addresses and map links
  only to people going" covers them too. Moving a meal's place, or bringing it back to the event,
  tells the people going, like any change of place.
- **RSVP IDs** (migrations/013). Everyone who RSVPs to an event, of any kind and whether for the
  whole event or just a meal, gets an ID counting up from 1 for that event: the first person going
  is #1, the next #2. Numbers are never reused (`gftvevents_rsvp_counters` keeps the last one
  handed out): if #3 takes back their RSVP, the next person still gets a new number, and someone
  who RSVPs again gets a new one too. Changing meals keeps it. The person sees "Your RSVP ID: #12"
  on the event page and "RSVP #12" on their My events cards; editors see each attendee's number
  in the attendee list. Nobody else sees any.
- **Volunteers** (migrations/012). Only a convention takes them. Under Price and RSVP, the edit
  form's Volunteers section has "Taking volunteers": with it on, someone signed in ticks "I
  would like to volunteer at this convention" on the event page when they RSVP, and while going
  can change it (it saves at once) until the event is over. Signing up is not volunteering: in
  the attendee list on `/manage` an editor ticks **Volunteered** next to the people who really did
  (kept in `gftvevents_volunteers`, with who ticked it); a count reads "Volunteers: 4 signed up ·
  2 volunteered". A later convention can then give those people a benefit: tick "Give a benefit
  to the people who volunteered at an earlier convention", pick that convention (every other
  convention is listed, latest first), and set a percentage (up to 100) or an amount in the
  event's currency. The event page shows the offer to everyone ("Volunteered at Mega Con 2025?
  You get 20% off."), and each confirmed volunteer of that convention sees "You volunteered at
  Mega Con 2025, so you get 20% off here."; the attendee list marks who "Gets the volunteer
  benefit". Nothing is taken off a price yet: applying it (discount codes) comes later. Whether
  someone signed up or volunteered goes only to them and to editors. An editor removing someone
  from the attendee list also removes their Volunteered tick; someone taking back their own RSVP
  after the convention keeps it, since they did volunteer.
- **Timetables and itineraries** (migrations/014). Any event can carry one, filled in under the
  edit form's Timetable tab, and the editor picks how the event page shows it:
  - **An itinerary** (the "timeline" view): a line down the side with a dot at each time of day
    and what happens then ("12:00: Travel to the border"). A step has a time only, no end or
    room, and counts as going on until the next step's time. The section is headed "Itinerary".
  - **A timetable** (the "grid" view): rooms (a name and a short tag such as "Level G", in
    column order) and items with a day, start, optional end (earlier than the start: the next
    day) and room. Visitors switch between a **table** (one day at a time, a column per room
    used that day, a row per half hour, like a con's printed schedule) and a **list**; the
    choice is kept in their browser, and a phone starts on the list.

  Both mark what is on now (highlighted, "Now"), fade what is over and mark what is next; the
  table draws a line at the current time and opens scrolled to it. Days and times are wall-clock
  in the event's zone, as typed, so the timetable stays put if the zone changes. An item or room
  card saves once it is left, like a ticket tier. While Itinerary is picked, the rooms and each
  item's end and room are hidden but kept. The event page shows it to everyone who can see the
  event, except while the dates are to be announced. A change people can see (not switching
  between the two views) tells the people going, batched like a change of time or place.
- **The event's link** (migrations/015). The edit form's Link is a button on the event page, and
  the editor picks what it says: Tickets and website, Tickets, Website, Join the group, Register,
  or their own words (up to 40 characters; until they are typed it says "Tickets and website").
- **Cross-border events** (migrations/015). An event held outside Singapore, or drawing people
  from other countries, is ticked "Cross-border event" under Basics; setting Kind to Convention
  ticks it (the editor can untick it), and the conventions already there were marked by the
  migration. It shows a "Cross-border" chip. Every account has a **country of origin** (Singapore,
  Malaysia and Indonesia first, then every other country): new public accounts pick it at sign-up,
  and anyone, staff included, sets it in the account page's Profile tab, which is marked
  while it is missing (locked once set since migrations/024; an admin corrects it). On a cross-border event:
  - an RSVP needs a country of origin. Without one the page says so, with a "Set my country"
    button that goes to the Profile tab and comes back to the event once it is saved. Someone
    already going (from before the event was made cross-border) can still change or cancel;
  - the link needs one too. Signed out, the button signs in first; signed in with no country, it
    goes to set one. The server leaves the link's address out of the answer until then. Editors
    always get it;
  - editors see each attendee's country (or "Country not given") in the attendee list, with a
    count per country ("From: Singapore 40 · Malaysia 12"). Nobody else sees anyone's country, and
    no other event sends it.
- **Checkout and payment methods** (migrations/016). Under Price and RSVP, a paid event's Payment
  section ticks any of: **Pay on the day** (a plain RSVP, no payment page), **Payment link** (the
  editor pastes it) and **QR code** (the editor uploads a picture, any shape, uncropped; kept as a
  lossless PNG up to 1200 px so it still scans). With a link or QR code ready, the event page's
  RSVP button becomes **Get a ticket**, which opens `/checkout?slug=...`: one ticket for the whole
  event, for the person signed in (a tier, when the event sells tiers), any volunteer benefit taken
  off, the way to pay, and the order. Reserving by link or QR code takes one of the event's spaces
  at once (no expiry) and shows the link or QR code (only then: neither goes to anyone else) and
  the organiser's instructions. The person then reports a screenshot of the payment (WebP, at
  most 1600 px; needed, `payment_proof_required`, since it shows they paid) and, if they like, a
  payment reference, and can report again (keeping the screenshot sent) or pay another way until
  it is confirmed. Editors see each attendee's tier, amount, method, status and reference, open the
  screenshot (`api/manage/payment-proof.js`, editors only, never cached), and tick **Paid**, which
  tells the person by push and Telegram. A ticked method that cannot be offered yet is explained
  under it, never refused: a link or QR code needs one amount (tiers, or no Up to), the link, or
  the QR code. People coming just for a meal pay nothing here. Taking back a paid RSVP asks first
  (refunds are the organisers' business). QR codes and screenshots live in the private
  `gftvevents_payments` bucket, and a screenshot is deleted when it is replaced or its RSVP goes
  (taken back, removed by an editor, the event or account deleted).
- **Attendee list as CSV.** Under Attendees and notes, **Download CSV** saves the list as
  `<event link>-attendees-<date>.csv` (built in the browser from what the list shows, nothing
  new from the server): RSVP ID, name, username, account, RSVP time, what they come for, and,
  where the event has them, country, volunteering, fursuiter, the payment (tickets, method,
  status, amount, currency, reference, screenshot and photo links, times), contact details,
  account details and registration answers, one column each. UTF-8 with a byte order mark, and
  a cell starting with = + - @ gets a leading apostrophe so a spreadsheet never runs it.
- **Each tier its own ways to pay.** A tier card ticks its own ways to pay (on the day, link, QR
  code), none for the event's, and can have its own payment link and QR code in place of the
  event's. Tiers keep an id, by which the server keeps a tier's QR code across autosaves (the form
  never sends it; it is uploaded on its own once the tier has saved). Checkout offers each ticket
  only its tier's ways, shows the link or QR code of the tier bought, and lets "Pay another way"
  pick only among them; a buyer can open only their own tier's QR code. The event page's ticket
  cards say how a tier is paid for when it differs from the event. Taking a tier away deletes its
  QR code.
- **"Just Lepak Only"** (migrations/017). A paid event can let people come without a ticket, to hang
  out: a third RSVP choice beside "The whole event" and "just for the meal", "Just Lepak Only"
  unless the editor typed other words. Lepak people are going like anyone else (address, RSVP ID,
  reminders), take none of the event's spaces (so a full event still takes them), can tick meals
  too, and have their own cap. Editors see them marked on the attendee list, with a count.
- **Contact details** (migrations/021, `js/contact-fields.js`). Under Price and RSVP, an editor
  can ask the people going how to reach them: tick Phone number, Telegram username and Discord
  username, and add up to five fields of their own, each with a label and the kind of value typed
  in it (a phone number, an email address, a username, any text). A rule says what people must
  give: at least one of them (the default), all of them, or none. The RSVP box and the checkout
  page show the fields, filled in from what the person gave other events (and their linked
  Telegram), say what is missing or wrong before anything is sent, and the server checks every
  value again (a Telegram username of 5 to 32 letters, digits and underscores; a Discord
  username, lowercase; a phone number of 6 to 15 digits; and so on). Someone already going can
  fill them in or change them from the RSVP box, and is told when the event asks for more than
  they gave. Only the event's editors see them, on the attendee list, a phone number, email or
  Telegram username as a link.
- **Editors of one event** (migrations/018). An admin adds any active account as an editor of a
  specific event, from that event's Organisers tab (admins only). The username box is a dropdown:
  as the admin types, it lists the accounts whose username or display name holds the text
  (`GET /api/manage/event-editors?id=&search=`), and left empty, those active in the last 30
  days. An event editor
  sees only their events on `/manage` (no New event, no staff tools), edits every section and
  manages attendees, but cannot change the Status or release time (the server keeps them), create
  or delete events. Their rights work only while two-step sign-in (an authenticator app or a
  passkey) is on; the tab warns until it is. They preview their unreleased event and get "Edit this
  event" on it.
- **Alerts for admins and organisers** (migrations/026, `api/_lib/staff-alerts.js`). The bot
  sends Telegram alerts to the admins' chats, `ADMIN_CHAT_IDS` (a person's or a group's chat ids,
  separated by commas or spaces): each new attendee as they join, each payment reported (to be
  checked) and confirmed, and each new event once it is published, sent once the editor stops
  saving (the same 45-second wait as change notices) or at its release time when that is later
  (the cron sends any left over), and each passed ID check as one line, "otter has verified using HelloID" (or
  Didit, Veriff), whether the checks or an admin approved it (`api/_lib/admin-chats.js`). On the same Organisers tab, an admin lists an event's organisers'
  chats (up to 10; **Send a test** checks each): they hear about the event's new attendees once each
  has given every detail it asks for (contact details by its rule, the registration form's answers;
  at once, or when they finish them later; once per attendee), and its payments once confirmed. An
  alert carries the person's name, username, RSVP ID, what they are coming for, their ticket and
  payment, their contact details and how many are going, never an email or form answers. `/chatid`
  to the bot, in a group or a private chat, answers with that chat's id.
- **Event list by status.** `/manage`'s event list has Published (released or scheduled), Drafts and
  Cancelled, each with its count and pages; going back from the form opens the status of the event
  that was open.
- **Fursuiters** (migrations/023). Under Price and RSVP, an editor can tick "Ask people going
  whether they are fursuiters", on any kind of event. People signed in then see "I'm a
  fursuiter" by the RSVP button and at checkout; it goes with the RSVP, and someone going can
  tick or untick it (saved at once) until the event is over. The attendee list marks each
  fursuiter and counts them. Unticking the setting hides it all and keeps what people said.
- **Registration forms** (migrations/024, `js/registration-fields.js` holds the rules). Under
  Price and RSVP, an editor ticks "Ask a registration form", on any kind of event; setting Kind
  to Convention ticks it (the editor can untick it). The form starts from ready-made questions,
  each ticked to ask it and marked required or not: badge name, NFC website URL on the con badge
  (https:// only), "Are you fursuiting?" (Yes or No), handler name(s), con badge photo, T-shirt
  size (the sizes can be changed), "I will be accompanying a minor", a donation (paid events
  only) and the Code of Conduct (always required; it always links HelloEvents' own `/conduct`, and
  the editor can add up to three of the event's own rules, each a link with an optional name, shown
  by the link's host when unnamed; a form saved with the old single link reads it as one unnamed
  rule). Three more come from
  the person's account rather than the form: legal name, date of birth and emergency contact.
  The editor adds up to ten questions of their own (short or long text, a website link, Yes or
  No, one from a list, a tick box with an optional link, or a photo), each with a label, a hint
  and required or not (`js/manage-registration.js`). A form never set up is the ready-made
  defaults (`registration_fields` null). People answer it with "I am going" on the event page,
  or at checkout with their ticket (`js/registration-form.js`); the form says what is missing or
  wrong before anything is sent, and the server checks every answer again. A photo is made a WebP
  in the browser, uploaded on its own as soon as it is picked (`api/events/registration-photo.js`)
  and kept in the private `gftvevents_payments` bucket under `reg/<event>/<account>/`, so an
  answer can only ever name the person's own photo; the RSVP checks the file is there. Only the
  person and the event's editors see a photo (never cached), and it is deleted with the RSVP,
  the event or the account. "Are you fursuiting?" sets the fursuiter flag too (migrations/023),
  so the attendee list's marks and count keep working, and the plain "I'm a fursuiter" box is
  hidden while the form asks it. The donation is added to the ticket's total at checkout and is
  fixed once the order holds it.
- **Registration details card.** Someone going to an event with a form sees "Registration
  details" at the top of the event page (`js/registration-card.js`): their badge name and the
  tier they hold, "Badge: N" (their RSVP ID), the account details the form asks for, and every
  answer, each with a pencil that opens just that question to change, while registration is open
  for them: RSVPs open, the event not over, and none of their tiers closed. Each ticket tier can
  have a "Sales close" time (in the event's zone): after it, the tier is not sold, and its holders
  can no longer change their answers or upgrade from it. A question added after someone
  registered is pointed out on their card.
- **Upgrading a tier.** From the card, "Upgrade registration tier" opens checkout on the
  upgrade: it swaps the dearest tier they hold one of for a dearer one still on sale that can be
  paid with the rest of their order (`event-rules.js upgradeOptions`). What they have paid so far
  is kept (`payment_credit`), so only the difference is owed; the order waits for payment again,
  checkout shows "Paid before upgrading" and "Left to pay", and the editor ticks Paid once the
  difference arrives. Not while a reported payment waits for a check, and not once registration
  has closed for them.
- **Personal details on the account.** The account page's Profile tab has the legal name, date of
  birth, country of origin and an emergency contact (name and number). The first three are
  filled in once and then locked (greyed out): an admin corrects one, after checking who the
  person is, under "Correct a personal detail" in `/manage`'s Password resets tab (blank clears
  it, so they can fill it in again; in the audit log). The emergency contact can change any time.
  None is required at sign-up: an event whose form needs one sends the person to the Profile tab
  (`?need=`), which points out what is missing and goes back to the event once saved. Editors see
  only the details the event's form asks for: the legal name, the emergency contact, and from
  the date of birth the age on the day the event starts and whether that is under 18 (the full
  date only when the form asks for it).
- **Organiser.** The edit form's Organiser is a list of GFTV's teams (`js/manage-organiser.js`,
  as the GFTV jobs portal lists them: CIISC, CIO, CCS, MAWS, PAL, PSOSC and TIDSC), or **Other**,
  which shows a box to type anyone's name in. It is stored as text, a team by its full name.
- **Feed search.** The home page searches title, summary, venue, city, country and organiser, every
  word, within the When and Kind picked, as it is typed; the search is kept in the address
  (`/?q=...`). Typed symbols are only text: the search is a nested PostgREST filter under the
  release check (`event-rules.js releasedFilter`, `searchWords`).
- **Page tours** (`js/tour.js`, `js/tours.js`, after `docs/page-tour-spec.md`). The first time
  someone opens the feed, an event, checkout, their account or `/manage`, the page dims and a
  chalk arrow points at each thing worth knowing, one line at a time, with Next and Skip. Each tab
  (and each section of the edit form) has its own short tour the first time it is opened, and
  steps for things that are not on screen (another role's tabs, an empty list) are left out. The
  header's **?** button replays the tours for the page and tab on show. What has been seen is kept
  in `localStorage` (`tour.seen`); the end-to-end tests mark every tour seen unless a test asks
  otherwise. Registration forms (migrations/024) brought tours of their own, under new ids so
  people who saw the older tours still see them once: the form in the RSVP box
  (`event.registration-form`), the Registration details card (`event.registration`), the form
  and the upgrade at checkout (`checkout.registration`, `checkout.upgrade`), the personal details
  on the Profile tab (`account.personal`), the edit form's Registration form section and tier
  closing times (`editor.registration`), and the admin's personal detail fix
  (`manage.personal-fix`). A page calls `checkTours()` (`js/tour.js`) when one of these appears
  after it has drawn, such as the card after an RSVP.
- **Link previews.** `/e/<slug>` is served by `api/events/page.js`: `event.html` with the event's
  own title, when and where, summary and cover picture in its Open Graph and Twitter tags, so a
  link unfurls as the event in Discord, Telegram, WhatsApp, X and iMessage (the same idea as SG Bus
  Timings' share pages). The cover goes out as a JPEG from `api/events/embed-image.js`, since not
  every app reads WebP. Drafts and events not released yet get the site's own tags.
- **The account page** has the profile at the top and tabs below it: My events,
  Notifications, Security, and Profile: the country of origin for everyone, and for public
  accounts, renaming or deleting the account.
  The open tab is kept in the address (`/account#security`).
- **Notifications**, chosen on the account page: changes of time or place or timetable (or a cancellation) of
  events you are going to, reminders before them, and, off by default, new events. They go by
  Web Push to the browsers you switch on (subscriptions stored in Upstash Redis) and, if you choose,
  to your linked Telegram chat. A push notification, which can show on a locked screen, carries only
  what the public event page shows. Reminders and new-event notices come from the cron
  `/api/cron/notify`, every ten minutes. Because the edit form autosaves field by field, change
  notices are batched: they go out about 45 seconds after the editor's last save, once, comparing
  the event with how it was before the first change (migrations/006); the cron sends any left over.
  A change of when or where names each thing that changed ("Meeting location changed", "Dinner
  location added", "Date and time changed"); its Telegram message shows each one's before and now,
  then every place of the event in tables like a reminder's. Joining an event sends a "You're
  going" notice the same way (whatever the notice choices, like a payment confirmed), with every
  place and the meals the person is coming for.
- **Reminders** (migrations/011). Each account ticks any of 1 hour, 2 hours, 3 hours, 1 day and
  1 week before (a day before to start with). Each time goes at most once per RSVP, within five
  minutes of it; if two have come at once (a cron that was down), only the closer one goes. A time
  that came before someone said they were going is skipped, and an event whose start time is to
  be confirmed gets only the day and week reminders. The push notification, which can show on a
  locked screen, says only when and where. The Telegram reminder is a rich message (headings and
  tables, with a plain-text fallback) with everything someone going sees on the event page: when it
  starts and ends, the whole event or which meals they are coming for, the online link, every
  place (event location, meeting location, custom ones) with its street address, country and map
  link, and each meal held somewhere else with its own places (just their meals, for someone
  coming only for some), then the event link.
- **The bot and the notices speak the account's language** (migrations/029,
  `api/_lib/bot-text.js`). The site saves the language someone uses it in (English, Chinese,
  Malay or Tamil) to their account whenever it differs (`js/app.js`; the last one picked wins, and
  a browser that never picked one takes the account's). Everything sent to the account then comes
  in it: sign-in and password reset codes, the bot's replies and help in their linked chat,
  every notice (reminders, changes, joining, payments, HelloID decisions, new events, tests) by
  Telegram and by Web Push, and the emails (codes, confirming an address, a password reset), with
  dates, times and countries written the way that language writes them. A chat linked to no account is answered in its Telegram app's language when the site has
  it. Event titles and places go as the editors typed them, and the alerts to the admins' and
  organisers' group chats stay in English. The bot's strings are in `api/_lib/bot-text/`,
  `en.js` the source of truth; `tests/bot-text.test.js` checks every language has the same keys
  and placeholders.

- **HelloMiles** (migrations/030, `api/_lib/miles.js`, `api/_lib/miles-rules.js`,
  `api/_lib/fx.js`). HelloEvents' own points. They never expire. One is worth S$0.01 when spent
  (100 = S$1, the same anchor as KrisShop's 100 KrisFlyer miles to S$1), and everything is pegged
  to SGD: an amount in another currency is converted at the day's rate from the uwuCurrency API
  (`api.currency.uwuapps.org/v2/rates?base=SGD`, augy-studios/currency-converter), kept in memory
  and in `gftvevents_fx_rates` for 6 hours and used for up to 14 days when the API is down. Each
  row of the ledger, `gftvevents_miles`, is one thing earned or spent, keyed by account and source,
  which is what makes "once" hold:
  - **2FA**: 100 for each of an authenticator app, a passkey, a linked Telegram chat and a
    confirmed email, once per account, ever (Telegram and email once 2FA is on, as only then are
    they a second step). Removing a method keeps them; adding it again earns nothing more.
  - **ID check**: 500, once, for passing HelloID, Didit or Veriff.
  - **Spending**: the event's earn rate (5 unless an admin sets 0 to 10 in steps of 0.5,
    migrations/031) for every S$1 actually paid for a ticket (not the HelloMiles part), rounded
    down, once an editor ticks Paid; taken back if Paid is unticked or the RSVP goes. The ticket
    keeps the rate it had when it was ticked Paid (`payment_miles_earn_rate`), so changing the
    event's rate later only changes tickets ticked after that; tickets paid before migrations/031
    keep the 1 per S$1 they earned.
  - **Checking in at a free event**: what the edit form's **HelloMiles** tab sets (0 to 1,000, 100
    unless changed), however they are checked in; taken back if the check-in is undone.
  - Methods and checks from before HelloMiles, and tickets already marked Paid, are added the next
    time the person's account page or a checkout opens (`syncMiles`); the migration adds the 2FA
    and ID check rows it can work out in SQL.
  The **HelloMiles** tab also lets the organisers take them on tickets (off by default) up to a cap
  in SGD per ticket (S$10 unless changed). At checkout, for a ticket paid by link or QR code (never
  on the day), "Use N HelloMiles for X off" is ticked, and as many as reach the cap or the whole
  order are spent at once under a lock (`gftvevents_miles_redeem`); a ticket they cover whole is
  paid at once. They come back if the RSVP goes (taken back, removed by an editor, the event
  deleted) or the ticket is switched to paying on the day. Editors see the HelloMiles and what they
  took off on the attendee list and in the CSV; the person sees their balance and history on the
  account page's **HelloMiles** tab (`js/account-miles.js`, `api/me/miles.js`).
  **HelloMiles rates** (migrations/031), on the same tab for a paid event: the earn rate above,
  and the redemption rate, how many HelloMiles make S$1 off a ticket at this event (1 to 100, 100
  unless changed; fewer makes each worth more). Only admins change them (`api/manage/events.js`
  drops them from anyone else's save); editors see them. A ticket already checked out keeps what
  its HelloMiles took off. The event page says either rate when it is not the usual one, and the
  checkout says the redemption rate. The account page's "worth" is at the usual 100.
- **More ways to check yourself in** (migrations/030), on the check-in page's Self check-in tab,
  beside the changing QR code, after uwuHere's:
  - **Same wifi** (`js/wifi-checkin.js`, PeerJS 1.5.4 vendored in `js/vendor/peerjs.min.js`, MIT).
    The check-in page waits on the PeerJS broker (`0.peerjs.com`, allowed in the CSP) under a name
    made from the event id with the site's key (`api/_lib/checkin.js wifiPeerId`), and keeps the
    screen awake. "I'm on the venue's wifi" on the pass connects the phone straight to it over a
    WebRTC data channel and sends the person's own check-in code, which the page checks in as a
    scan (`how: 'wifi'`, offline too). Both ends are made with **no ICE servers at all**, no STUN
    and no TURN, so only local addresses are offered and only devices on the same network (or one's
    hotspot) can connect; the page also refuses a channel whose path is not local. Guest wifi that
    keeps devices apart blocks it. The broker sees peer names and addresses, never the code.
    Bluetooth and "nearby devices" are not possible from a browser (no Web Bluetooth on iPhones,
    and no browser can advertise); they wait for a HelloEvents app.
  - **Location**: the organiser sets the spot with their phone ("Set the spot to where I am now")
    and a radius (25 to 1,000 m, 100 unless changed). "Use my location" on the pass sends the
    phone's position once; `api/events/checkin.js` accepts it within the radius plus up to 100 m
    of the phone's own accuracy. Only the distance is worked out: the position is never stored or
    logged. The Permissions-Policy allows geolocation for this site only.

## Setup, in order

The Telegram bot (made with @BotFather) and Cloudflare Turnstile have their own step-by-step guide,
[`../SETUP.md`](../SETUP.md). Steps 6 and 7 below are the short version.

1. **Database.** In the Supabase SQL editor, run each file in `../migrations/` in number order,
   once, whole: `001_helloevents_schema.sql`, then `002_public_accounts_covers_notifications.sql`,
   then `003_resets_signup_allowances_name_filters.sql`, and each later one (004 to 025) in turn.
   Run `006_batched_change_notices.sql` before deploying the autosaving edit form: saving an
   event needs its two columns. Run `007_meal_only_rsvps.sql` before deploying meal-only RSVPs:
   the event page and RSVPs read its columns, and it replaces the RSVP function. Run
   `008_ticket_tiers.sql` before deploying ticket tiers: saving an event writes its columns. Run
   `009_meal_limits.sql` before deploying meal limits: the feed and event pages count spaces
   through its view, and it replaces the RSVP function again. `010_meal_changes_after_close.sql`
   replaces it once more, so people going can change their meals after RSVPs close. Run
   `011_reminder_times.sql` before deploying reminder times: the account page and the cron read
   its columns. Run `012_volunteers.sql` before deploying volunteers: the event pages, RSVPs and
   the edit form read its columns and table. Run `013_rsvp_numbers.sql` before deploying RSVP IDs: it numbers
   the RSVPs already there, and replaces the RSVP function so each new one gets the next number.
   Run `014_timetable.sql` before deploying timetables: the event pages and the edit form read
   its columns. Run `015_link_labels_cross_border.sql` before deploying link labels and
   cross-border events: sign-up, the account page, RSVPs and the event pages read its columns.
   Run `016_checkout_payments.sql` before deploying checkout: the event pages, RSVPs, the edit
   form and the attendee list read its columns, and it creates the private `gftvevents_payments`
   Storage bucket. Run `017_lepak.sql` before deploying "Just Lepak Only": it replaces the RSVP
   function (every RSVP sends its lepak setting) and the view the spaces are counted from. Run
   `018_event_editors.sql` before deploying editors of one event: the session, `/manage` and the
   event pages read its table. Run `019_event_gallery.sql` before deploying galleries: the event
   pages, the edit form and the cover upload read its table and the events' two new columns. Run
   `020_rich_descriptions_stickers.sql` before deploying rich descriptions and sticker packs: it
   allows longer descriptions, adds the sticker tables and creates the private
   `gftvevents_stickers` Storage bucket. Run `021_contact_details.sql` before deploying contact
   details: the event pages, RSVPs, checkout, the edit form and the attendee list read its
   columns. Run `022_tier_baskets.sql` before deploying tier baskets (several tiers bought at
   once): RSVPs, checkout, payments and the attendee list read its column. Run
   `023_fursuiters.sql` before deploying the fursuiter question: the event pages, RSVPs, checkout,
   the edit form and the attendee list read its columns. Run `024_registration_forms.sql` before
   deploying registration forms: sign-in reads the account's new personal columns, and the event
   pages, RSVPs, checkout, the edit form and the attendee list read the event and attendee ones.
   Run `025_tier_limits.sql` before deploying limits on people per tier: it replaces the RSVP
   function (a checkout sends the tiers it buys) and adds the functions that count and check
   each tier's places, which the event pages, checkout and upgrades call. Run
   `026_staff_alerts.sql` before deploying admin and organiser alerts: the event pages, RSVPs,
   payments, the edit form and the cron read its columns. Run `027_id_checks_checkin.sql` before deploying
   ID checks, check-in and entry codes: sign-in reads the account's new ID columns, the event
   pages, RSVPs, checkout, the edit form and the attendee list read the event and attendee ones,
   and it drops the venue sign-up allowances' table, which nothing reads any more.
   `029_account_locale.sql` adds the account's language for the bot, notices and emails. It can
   run before or after the deploy: until it has, everything works in English, the function logs
   ask for it once, and the column is looked for again every five minutes
   (`api/_lib/locale-column.js`). Run `030_hellomiles_checkin_methods.sql` before deploying
   HelloMiles and the new self check-in ways: the event pages, RSVPs, checkout, payments, the edit
   form and the check-in page read its columns and tables, and it adds the HelloMiles that 2FA
   methods and ID checks people already have earn. Run `031_hellomiles_rates.sql` before
   deploying the per-event HelloMiles rates: the event pages, checkout, payments and the edit form
   read its columns. It sets every event to earn 5 per S$1. Run `033_shared_email_quota.sql`
   before deploying the shared email quota: `api/_lib/email-quota.js` then reads and writes
   `gftv_email_quota` through `gftv_email_quota_record`, and until the migration has run the quota
   is not read (email is offered as before; Resend's 429 still stops it). It carries over what
   `gftvevents_email_quota` last saw; once the deploy is live, drop that table (the commented
   line at the end of 033).
   A migration is never edited after it has run; changes go in a new numbered file. 002 also
   creates the `gftvevents_covers` Storage bucket.
2. **Environment variables.** In Vercel, set every name in `.env.example` (Production, and Preview
   if used). Required: `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `TOTP_ENCRYPTION_KEY`, `IP_HASH_SALT`,
   `CRON_SECRET`, and in Production `TURNSTILE_SECRET` and `TURNSTILE_HOSTNAMES` (step 7). Optional:
   Telegram, Web Push (`VAPID_*`) and Redis. Make random values
   with `openssl rand -hex 32`, and the push keys with `npx web-push generate-vapid-keys`.
3. **Redis (for push).** Vercel > Storage > Upstash for Redis (Marketplace), create a database and
   connect it to this project. Vercel sets `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.
   Redeploy afterwards.
4. **Vercel project.** Root directory `main-site`. `vercel.json` sets the region (sin1), the
   `/e/<slug>` rewrite to the link-preview function (which bundles `event.html`), security headers, the daily cleanup cron and the notification cron (every ten minutes, so an hour-before reminder
   is on time; Vercel's Hobby plan runs crons only once a day, so this needs Pro).
5. **Domain.** Add `events.globalfurry.tv` to the Vercel project. Passkeys are bound to this
   hostname (`SITE_URL`), so they do not work on preview URLs.
6. **Telegram (optional).** Make a new bot with @BotFather (not the OneLink one: a bot has one
   webhook; [`../SETUP.md`](../SETUP.md) walks through BotFather, the command list and testing),
   set `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME` and `TELEGRAM_WEBHOOK_SECRET`, deploy, then
   point the bot at the site:

   ```sh
   curl -X POST "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook" \
     -H "Content-Type: application/json" \
     -d '{"url":"https://events.globalfurry.tv/api/telegram/webhook","secret_token":"<TELEGRAM_WEBHOOK_SECRET>","allowed_updates":["message"],"drop_pending_updates":true}'
   ```

   Check it with `curl "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/getWebhookInfo"`. Messages
   go out with `sendRichMessage` (Bot API 10.1 Rich Messages) and fall back to a plain message.
   Without Telegram, members reset a forgotten password with a backup code or a code from an admin.
7. **Turnstile.** The widget exists and its site key is built in (`api/_lib/turnstile.js`). In
   Cloudflare, check `events.globalfurry.tv` is on the widget's hostnames; in Vercel (Production)
   set `TURNSTILE_SECRET` to the widget's secret and `TURNSTILE_HOSTNAMES=events.globalfurry.tv`,
   then redeploy. It guards sign-in, sign-up and starting a password reset (actions `login`,
   `signup`, `reset`). Production without the secret refuses those forms (fail closed); local and
   preview deploys without it skip the check and show no widget. See [`../SETUP.md`](../SETUP.md)
   section 6.
8. **Android app link.** `.well-known/assetlinks.json` names `tv.globalfurry.events`; replace the
   placeholder fingerprint with the app signing key's SHA-256 before it is relied on.

## Checks

```sh
npm install
npm test             # unit and route tests, no network, database or Redis
npm run check-sw     # no skipWaiting() outside the update bar's message handler
npm run check-i18n   # en.json against every data-i18n key and t() call (see below)
npm run lint         # ESLint: the readability rules (no ternaries, ?. or ??)
```

Bump `VERSION` in `sw.js` on every deploy that changes a served file, or nobody sees the update bar.

`check-i18n` runs the shared scanner `assets/i18n/check-keys.js`, which finds keys in `t(` calls.
HelloEvents' own code calls `translate(` since help desk #18's job 03, so keys used only there
aren't checked against `en.json` until the shared scanner also looks for `translate(`.

**End-to-end tests:** `npm ci`, then `npm run test:e2e`.

- Playwright starts `tests/e2e/server.js`. It serves this folder the way Vercel does (`vercel.json`'s
  clean URLs, the `/e/<slug>` rewrite and the security headers, so the real Content-Security-Policy
  applies). It runs the real API handlers in `api/` against the in-memory database and Redis that
  `npm test` uses.
- It's seeded from `tests/e2e/seed.js` before every test, and picks a free port.
- No `.env`, network, database or Redis is needed. Turnstile runs on Cloudflare's test keys with a
  local stub, every request to another site is answered by the test, Telegram is off, and pushes are
  recorded rather than sent.
- A test fails on any console error, uncaught exception, server error, or API answer carrying a
  field from `tests/harness.js`'s `SECRET_FIELDS`.
- It needs Chromium revision 1254 (`@playwright/test` 1.65.0). On another machine, run
  `npx playwright install chromium` once.
- A failed test leaves a trace in `tests/e2e/output/`: open it with
  `npx playwright show-trace tests/e2e/output/<test>/trace.zip`.
- The seed's upcoming events are dated 2032; move them on before then.

## Icons

`../tools/make-icons.mjs` draws the icon (`../tools/GHE-icon.svg`) and renders `GHE-main.png`,
`GHE-512.png`, `GHE-192.png`, `GHE-180.png`, `favicon.ico` and the small `gftv-flag.png`:
`cd ../tools && npm install && npm run icons`.

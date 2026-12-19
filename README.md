# Bookshelf

A home for the comics and books you own, are reading and want to buy, laid out like a real bookcase. It runs on your tablet and you open it from any phone, tablet or laptop on the same Wi-Fi.

- Four shelves: **Currently reading**, **On the shelf** (owned, not read yet), **Finished** and **Wishlist**.
- Drag a spine to another shelf to change its status, or within a shelf to reorder it. On a touchscreen, press and hold for a moment, then drag.
- Tap anything to open it: track your page, rate what you finished, and keep wishlist prices, ₹/page, where to buy and priority.
- Switch between **Spines** and **Covers**, filter by Comics or Books, search, filter by category, and sort a shelf.
- **Add anything by typing its title.** Tap **+**, start typing, and matches from Google Books and Open Library appear. Tap the right one and it fills in the title, creators, publisher, pages, year, ISBN, description, comic or book, category, cover, and (for the wishlist) the Indian list price when Google has one. Add something without picking a match and it still fills in what it can from the closest confident match.
- **Look up details for anything already on your shelves.** Open an item and tap **Look up details**: pick the right edition and it fills only the empty fields. **⋯ → Fill in missing details from the internet** does this for the whole collection.
- **Price tracking with drop alerts.** Paste an Amazon link (full or `amzn.in` short link) into an item's **Prices** card, or paste it straight into the title box when adding something. The tablet checks every tracked link every few hours and alerts you when a price drops, reaches your target price, or something comes back in stock. Other shops that publish standard product data (Bookswagon and many others) work too, on a best-effort basis.
- **Covers for everything.** The first time the server starts, it looks up a cover for every item on Google Books and Open Library and saves the images on the tablet (`data/covers/`), so they load instantly and work offline. If a cover is wrong or missing, tap the item and choose **Choose a different cover** to pick from the matches, or paste any image link. New items get a cover automatically when you add them. **⋯ → Look up missing covers again** retries anything it couldn't find.
- Changes save to the tablet and sync to every open screen within a few seconds.
- **⋯ → Export** gives you a JSON backup or a CSV for spreadsheets.

The starter collection comes from the "Comics Collection" Google Sheet plus books from the shelf.

## Run it on an Android tablet (Termux)

Install [Termux from F-Droid](https://f-droid.org/packages/com.termux/) (the Play Store version is outdated), then:

```sh
pkg update -y && pkg install -y nodejs-lts git
git clone https://github.com/agarwalsarthak121/bookshelf.git
cd bookshelf
sh start.sh
```

It prints the address to open, for example `http://192.168.1.23:5180`. Open that on any device on the same Wi-Fi. The app is already built, so there is no `npm install` step.

On the first start it fetches covers in the background (about a minute for 100 items). The stats bar shows the progress, and covers appear as they arrive.

`start.sh` keeps the tablet awake (`termux-wake-lock`) and runs the server in the background, logging to `bookshelf.log`. Useful commands:

```sh
sh start.sh            # start (or restart) in the background
sh start.sh stop       # stop it
tail -f bookshelf.log  # see the address and any errors
node server/server.js  # run in the foreground instead
```

To use a different port: `PORT=8080 sh start.sh`.

### Price alerts on your phone and tablet

Open the app, then **⋯ → Price alerts…**

- **Phone:** install the free **ntfy** app (Play Store or F-Droid). In Bookshelf tap **Make one** to create a private topic name, then in ntfy tap **+** and subscribe to that exact name. Tap **Send a test alert** to check it.
- **Tablet:** install **Termux:API** from F-Droid (same source as Termux), then run `pkg install -y termux-api` in Termux. Restart Bookshelf afterwards.

Prices are checked every 6 hours by default (3 to 24 in settings), with a pause between shops so Amazon doesn't block the tablet. If Amazon asks for a captcha, that round stops and tries again next time. The error shows on the item.

### Start it automatically when the tablet boots (optional)

Install **Termux:Boot** from F-Droid, open it once, then:

```sh
mkdir -p ~/.termux/boot
printf '#!/data/data/com.termux/files/usr/bin/sh\ncd ~/bookshelf && sh start.sh\n' > ~/.termux/boot/bookshelf
chmod +x ~/.termux/boot/bookshelf
```

### Updating

```sh
cd ~/bookshelf && git pull && sh start.sh
```

Your library lives in `data/library.json`, covers in `data/covers/`, and prices and alert settings in `data/prices.json` and `data/settings.json`. Git ignores both, so updates never touch them. The server also keeps rolling backups in `data/backups/`.

## Working on the code

```sh
npm install
node server/server.js   # API on :5180
npm run dev             # Vite dev server with hot reload, proxies /api to :5180
npm run build           # rebuild dist/ (commit it, so the tablet needs no build step)
```

The frontend is React with dnd-kit for drag and drop and framer-motion for the panels. The server (`server/server.js`) has no dependencies: it serves `dist/` and stores the library as one JSON file.

# A server of your own

Bento also runs on [Cloudflare](https://www.cloudflare.com), so no PC has to be on. The free plan is enough for one person. You need a domain at Cloudflare, [Node.js](https://nodejs.org) and a little patience. This is for people who like to do such things: there is no support for it.

1. **Get the code.**

   ```sh
   git clone https://github.com/cubosaur/bento.git
   cd bento
   npm install
   npx wrangler login
   ```

2. **Make the places for the data.** The first command prints a `database_id`.

   ```sh
   npx wrangler d1 create bento
   npx wrangler r2 bucket create bento-media
   npx wrangler r2 bucket create bento-backups
   ```

3. **Say who may come in.** In the Zero Trust dashboard of Cloudflare: Access, Applications, add a self-hosted application for the address of your Bento (for example `bento.example.com`), with one policy that allows your email address. Note its **AUD tag** and your team domain.

4. **Write your settings.** Copy `wrangler.jsonc` to `private/wrangler.jsonc` and change in the copy:
   - `main`, `assets.directory` and `migrations_dir` start with `../`, as in `../worker/index.ts`
   - `routes`: take away the `//` and put in your address
   - `d1_databases`: add your `database_id`
   - `vars`: the team domain, the AUD tag and your email address

   Git never takes the folder `private`.

5. **Start it.**

   ```sh
   npm run db:migrate
   npm run deploy
   ```

6. In Bento, pick **On my own server** and type the address.

## More than one person

Each person has a Bento of their own at the same address: their own data, pictures, settings, PINs and backups. Nobody sees anything of the others. For Sam:

1. Make the places for the data. The first command prints a `database_id`.

   ```sh
   npx wrangler d1 create bento-sam
   npx wrangler r2 bucket create bento-sam-media
   npx wrangler r2 bucket create bento-sam-backups
   ```

2. In `private/wrangler.jsonc`:
   - `d1_databases`: a second one with the binding `DB_sam`, as the first
   - `r2_buckets`: two more, `MEDIA_sam` and `BACKUPS_sam`
   - `vars`: `"PEOPLE": { "sam@example.com": "sam" }`. Your own address stays in `ACCESS_ALLOWED_EMAILS`: people in that list share one Bento.

3. `npm run db:migrate`, then `npm run deploy`.

4. In the Zero Trust dashboard, let the address into the application of your Bento.

Who runs the server can read all that is on it, a journal behind a PIN too.

`npm run check:people` tests with two made-up people that nothing gets from one to the other.

## Agents

Claude Code and other agents can read your Bento and change things in it, if you let them. They get an address of their own, where nothing else is.

1. In the Zero Trust dashboard, add a second self-hosted application for that address (for example `bento-agents.example.com`), with the same policy. Under Advanced settings turn on **Managed OAuth**, **Allow localhost clients** and **Allow loopback clients**. Note its AUD tag.
2. In `private/wrangler.jsonc`, add the address to `routes`, and to `vars`: `AGENTS_HOST` (the address) and `ACCESS_AUD_AGENTS` (the tag). Then `npm run deploy`.
3. In Bento: **Settings › Agents**. It shows the command for Claude Code, and you pick for each plugin whether agents may read it or also change things. They never see the journal, Health or a locked canvas.
4. **Pictures from the PC** (if you like). An agent sends a file to a one-time address: it takes the pictures that were announced, once, for 15 minutes, and gives nothing out. Add one more address to `routes` (for example `bento-upload.example.com`) and to `vars` as `UPLOAD_HOST`. It has no application in Access. Two rules under Security keep everybody else away from it:

   | Rule | When | Then |
   | --- | --- | --- |
   | Custom | `(http.host eq "bento-upload.example.com" and not (http.request.method eq "PUT" and starts_with(http.request.uri.path, "/upload/") and len(http.request.uri.path) ge 53 and len(http.request.uri.path) le 54))` | Block |
   | Rate limiting | `(http.host eq "bento-upload.example.com")`, 40 requests in 10 seconds | Block |

To see a canvas and to take in pictures, the server uses Browser Run and Images of Cloudflare. Without a paid plan that is ten minutes of looking a day, and about 1600 new pictures a month.

Every change of an agent is listed there, with Undo. It takes back only what you did not change since.

What an agent reads goes to the company behind it.

**A new version:** `git pull`, `npm install`, `npm run db:migrate`, `npm run deploy`. Do this before you update the apps.

The server lets in only the email addresses in `vars`. Without them it lets in nobody.

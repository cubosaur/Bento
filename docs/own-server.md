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

## Agents

Claude Code and other agents can read your Bento and change things in it, if you let them. They get an address of their own, where nothing else is.

1. In the Zero Trust dashboard, add a second self-hosted application for that address (for example `bento-agents.example.com`), with the same policy. Under Advanced settings turn on **Managed OAuth**, **Allow localhost clients** and **Allow loopback clients**. Note its AUD tag.
2. In `private/wrangler.jsonc`, add the address to `routes`, and to `vars`: `AGENTS_HOST` (the address) and `ACCESS_AUD_AGENTS` (the tag). Then `npm run deploy`.
3. In Bento: **Settings › Agents**. It shows the command for Claude Code, and you pick for each plugin whether agents may read it or also change things. They never see the journal, Health or a locked canvas.

Every change of an agent is listed there, with Undo. It takes back only what you did not change since.

What an agent reads goes to the company behind it.

**A new version:** `git pull`, `npm install`, `npm run db:migrate`, `npm run deploy`. Do this before you update the apps.

The server lets in only the email addresses in `vars`. Without them it lets in nobody.

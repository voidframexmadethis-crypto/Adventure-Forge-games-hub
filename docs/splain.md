# Narrated explainer videos with Splain

`server/splain.ts` is a small server-side client for the Splain API. It turns
one question into a narrated explainer video. The request sends only the
question and selected options. It sends no files, so project files and customer
data stay out of the payload.

## Set the API key

Create a key in the Splain account settings. Never commit the key.

For the deployed Worker, store it as a Worker secret:

```bash
npx wrangler secret put SPLAIN_API_KEY
```

For a local test, set `SPLAIN_API_KEY` in your environment. The optional
variable is declared empty in `.env.example`.

## Test once

```bash
npm run splain:test
```

The test makes one create request with a fixed synthetic code example. It reads
no project files. Then it reads the explainer until it is ready, failed, or the
two-minute wait ends, and prints the video page.

## Worker route

`POST /api/studio/explainers` creates a narrated explainer from a question.

- Auth: the storage owner signed in with Freebuff (same-origin request)
- Body: `{"question": "How does a binary search work?"}`
- Response: `201` with `id`, `url`, `status`, and `embed_code`

The video is link-only (`public` audience in the Splain API: anyone with the
link can watch it, and search engines do not list it). If the key is missing,
the route returns `503 SPLAIN_KEY_NOT_CONFIGURED`. If Splain rejects the request,
the route returns `502 SPLAIN_REQUEST_FAILED` with Splain's status and error code.

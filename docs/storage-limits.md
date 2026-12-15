# Storage limits for Adventure Forge

Adventure Forge does not use hosted persistent storage. It keeps no Cloudflare
R2 bucket and no site storage binding.

## Where data lives

- Games, releases, and uploaded files stay in this browser's IndexedDB.
- Publishing uses a site update ZIP downloaded by **Publish to Store** in Owner
  Studio and added to the repository as `content/site-update.zip`. The workflow
  merges existing games and older releases before committing. A game is marked
  live only after **Verify Live Store** confirms the public site serves it.

## Limits

- Browser storage is limited by the browser and device. Clearing site data
  deletes local drafts and files.
- The site update ZIP carries each file twice: once in Base64 and once in
  Base85. The ZIP is larger than the original files.
- GitHub's web upload accepts files up to 25 MB. The repository also has its
  normal repository size guidelines.
- The workflow updates repository files. Rebuilding or deploying the public
  site is a separate host action unless the host is connected to the repository.
- There is no hosted upload quota because there is no hosted storage service.
- The app sets no cap on the number of games, releases, or files.

## No hosted provider

No replacement storage provider was connected. No API keys, tokens, or new
accounts were added. Removing hosted storage keeps uploaded files local to one
device until the site update ZIP is published.

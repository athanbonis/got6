# Third-party notices

Got6's themes use colour values from these projects. Only the colour values are used; no code. A few tokens in the light Gallery themes are nudged to pass AA contrast; they are marked in `src/shared/galleryThemes.ts`.

- Catppuccin palette (github.com/catppuccin/palette): MIT License, Copyright (c) 2021 Catppuccin. See `catppuccin-palette-LICENSE.txt`.
- Tokyo Night (github.com/folke/tokyonight.nvim): Apache License, Version 2.0. See `tokyonight.nvim-LICENSE.txt`. The project has no NOTICE file.
- Nord (github.com/nordtheme/nord, v0.2.0): MIT License, Copyright (c) 2016-present Sven Greb. See `nord-LICENSE.txt`.
- Everforest (github.com/sainnhe/everforest, v0.3.0): MIT License, Copyright (c) 2019 sainnhe. See `everforest-LICENSE.txt`.
- Rosé Pine palette (github.com/rose-pine/rose-pine-palette): MIT License, Copyright (c) mvllow. See `rose-pine-palette-LICENSE.txt`.
- Kanagawa (github.com/rebelot/kanagawa.nvim): MIT License, Copyright (c) 2021 Tommaso Laurenzi. See `kanagawa.nvim-LICENSE.txt`.

The Kokoro voice code (voice mode, #20) is ported from these projects:

- kokoro-js 1.2.1 (github.com/hexgrad/kokoro, folder `kokoro.js`, by hexgrad and Xenova): Apache License, Version 2.0. See `kokoro-js-LICENSE.txt`. Text clean-up in `src/shared/kokoroText.ts` and the phoneme-to-id and voice style steps in `src/shared/kokoroTokens.ts` are ported and changed (no eSpeak NG). The project has no NOTICE file.
- misaki (github.com/hexgrad/misaki, commit fba1236): Apache License, Version 2.0. See `misaki-LICENSE.txt`. `src/shared/kokoroG2p.ts` ports the English lexicon code from `misaki/en.py`. Its US dictionaries (`us_gold.json`, `us_silver.json`) ship in the package at `dist/web/voice/` (source `web/public/voice/`), compacted to one line each by `scripts/misakiData.ts`; the entries are unchanged. A copy of the licence and a NOTICE sit next to them. The project has no NOTICE file.

Logos shown in Setup, used unchanged (files in `web/src/logos/`, credits in `src/shared/logoCredits.ts`):

- Git (`git.svg`, from git-scm.com/community/logos, `Git-Icon-1788C.svg`): Git Logo by Jason Long, Creative Commons Attribution 3.0 Unported License. See `git-logo-LICENSE.txt`.
- tmux (`tmux.svg`, from github.com/tmux/tmux, `logo/tmux-logomark.svg`): Copyright (c) 2015, Jason Long, ISC-style licence. See `tmux-logo-LICENSE.txt`.
- GitHub (`github-black.svg`, `github-white.svg`, from brand.github.com, the Invertocat): a trademark of GitHub, Inc., shown only for the GitHub connection. There is no licence text to ship.

Not included: Gruvbox (github.com/morhetz/gruvbox). Its README says MIT/X11 but the repo ships no licence text or copyright line.

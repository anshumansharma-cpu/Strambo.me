# Strambo buttons and assets

Open `index.html` to see everything. Nothing to install or build.

- `strambo-library.css`: colors, fonts and every button. Class names start with `st-`, so they do not touch the site's own styles. It does set the custom properties `--purple`, `--link`, `--text`, `--quiet`, `--paper`, `--panel`, `--field`, `--line`, `--cream` and `--charcoal`, which strambo.me also uses, nearly all with the same values (`--quiet` is a little darker)
- `icons.svg`: all icons in one file: `<svg class="st-icon" viewBox="0 0 24 24" aria-hidden="true"><use href="icons.svg#play"/></svg>`
- `assets/`: every picture as an SVG
- `fonts/`: Nunito and Newsreader (SIL Open Font License). Apple devices use SF Pro Rounded for the buttons

```html
<link rel="stylesheet" href="strambo-library.css">
<button type="button" class="st-button">Find my flight</button>
<button type="button" class="st-button st-quiet">Keep reading</button>
```

Dark mode follows `data-theme="dark"` on the `html` element, as on strambo.me.

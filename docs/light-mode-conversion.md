# Native dark websites in light mode

The popup offers a per-site Dark / Automatic / Light choice. Automatic uses the system preference in Firefox (or the selected scheduling automation); explicit site choices take precedence. Existing custom color and engine settings remain available.

Dark-theme detection and light conversion have independent controls. In dark mode, the existing global dark-site list and detector hints keep native dark pages unchanged. In light mode, Dynamic Theme classifies the original page before applying color conversion. Already-light pages retain their original appearance. Theme attribute changes are observed so sites reacting asynchronously to a system change can be classified again.

Forced activation and exclusion lists are separate for light and dark modes. Selecting a list in the popup only changes which list is displayed; the separate default-activation checkbox changes the global policy. Manual site activation overrides automatic detection.

Dynamic Theme converts CSS background, text, border, gradient, and shadow colors while preserving alpha. Neutral dark surfaces are mapped near the selected light background; transparent light icons can be adapted without broadly inverting photographs. CSS and SVG filter engines reuse inverse filtering. Arbitrary custom static CSS is not converted.

## Validation

Unit coverage checks native dark color conversion, unchanged legacy light processing, CSS/SVG inverse filters, and stored-theme validation. The release build checks TypeScript and lint. Manual Firefox testing during development covered native light/dark pages, site activation, and system-mode transitions. These checks are not an exhaustive compatibility guarantee across websites or browser engines.

## Fork-only preferences

The personal fork migrates the old default gray light background to white and enables system scheme automation once. These migrations are separate from the general feature commit and should not be proposed upstream. No signing or local installation changes belong in the general feature diff.

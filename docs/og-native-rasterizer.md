# OG Image: Native Rasterizer

## Goal

`app/api/og/route.tsx` renders the recon link preview with satori and rasterizes the SVG with
native `@resvg/resvg-js`, instead of `ImageResponse` from `next/og`.

`ImageResponse` rasterizes with resvg-wasm, or with sharp when sharp can be imported. For
this layout both take roughly 450–600 ms per image at `OG_PREVIEW_SIZE` (840×441). Native
resvg-js takes about 100 ms. Satori takes 30–50 ms, so the rasterizer is the slow step.

## Layout constraints

The layout lives in `createPreviewContent` in `composables/recon/ScreenshotManager.ts`.
Only the OG route uses it.

- Don't add `overflow: 'hidden'` anywhere in the preview tree. Satori turns every element
  under a clipped ancestor into chained `<mask>` elements, and the masks make rasterizing
  several times slower. The layout doesn't need clipping:
  - Long lines run under `statsBox`, which comes later in the tree and has an opaque
    background, so it covers them.
  - `maxLines` and `calcMoveTextSize` keep lines inside the card vertically.
- `statsBox` sets `borderTopRightRadius`/`borderBottomRightRadius` to `p(8) - 1` so its
  background stays inside the wrapper's rounded border. Keep it in step with the wrapper's
  `borderRadius`.

## Changes

### Dependencies

- `pnpm add satori @resvg/resvg-js`
- Use satori `0.29.0`, the version `next/og` bundles now. That keeps the output the same.
  Upgrading is a separate task.

### `next.config.mjs`

Add `'@resvg/resvg-js'` to `serverExternalPackages`. It's a native `.node` addon that the
bundler can't pack. Next's built-in external list includes `sharp` but not resvg.

### `app/api/og/route.tsx`

Replace `new ImageResponse(element, options)` with:

1. `const svg = await satori(element, { width, height, fonts, loadAdditionalAsset })`.
   Pass the same Rubik font array as now.
2. `const png = new Resvg(svg, { fitTo: { mode: 'width', value: width } }).render().asPng()`
3. `return new Response(png, { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' } })`

The input handling, the cube simulation and the error handling stay as they are.

### Emoji

The label "🦜 Scramble of the Day" has an emoji, and Rubik has no glyph for it. `next/og`
handles emoji through satori's `loadAdditionalAsset`: it downloads the Twemoji SVG from
jsDelivr (`https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/svg/<codepoint>.svg`)
and returns it as a data URI. Plain satori does nothing for emoji, so the route has to
provide `loadAdditionalAsset`. When `languageCode === 'emoji'`, return a
`data:image/svg+xml;base64,...` URI for the parrot. Two ways:

- Download from jsDelivr and cache the result in module scope, the same as `next/og` does.
- Return a parrot SVG shipped with the app. This avoids a network call during render. Ask
  the user to add the SVG file. Don't write SVG path data by hand.

Ask the user which one to use.

### Optional: palette PNG

The user hasn't decided on this. Don't implement it unless asked.

The image is flat colors and text, so an indexed PNG is much smaller: 18–24 KiB, versus
50–61 KiB for resvg's own `asPng()`. The cost is an extra encode, measured at about
90 ms when the layout still had its clipping. It hasn't been measured on the current layout.

To do it, encode resvg's raw pixels with sharp instead of calling `asPng()`:

```ts
const rendered = new Resvg(svg, { fitTo: { mode: 'width', value: width } }).render();
const png = await sharp(rendered.pixels, {
  raw: { width: rendered.width, height: rendered.height, channels: 4 },
}).png({ palette: true }).toBuffer();
```

`sharp` is in `node_modules` only as a dependency of Next. Add it to `package.json` with
`pnpm add sharp` before importing it. Next already treats `sharp` as an external package.
sharp is native too, so the deployment risk below applies to it as well.

## Deployment risk

`@resvg/resvg-js` installs a platform-specific binary package, such as
`@resvg/resvg-js-linux-x64-gnu`. pnpm installs only the one for the build machine.

- The Amplify build machine and the Lambda that serves the route must have the same CPU
  architecture and both use glibc.
- Next's output tracing must copy the `.node` file into the deploy bundle. With the package
  in `serverExternalPackages` it normally does.

A local build doesn't catch either problem. After deploying, request an `/api/og/` URL that
uses the scramble of the day and check that the image loads and shows the parrot.

# Forma

Forma is a browser based vector editor for creating and editing SVG artwork. It includes editable layers, path tools, templates, SVG code editing, export options, and light and dark themes. Documents are edited locally in the browser.

## Features

- Draw and edit shapes, text, and Bezier paths.
- Organize artwork with layers and groups.
- Import SVG markup and edit the generated vector elements.
- Export artwork as SVG, PNG, JPG, WebP, or React TSX.
- Switch between light and dark themes.

## Requirements

- Node.js 20 or newer
- npm

## Run locally

```sh
npm install
npm run dev
```

Vite prints the local development URL, usually `http://localhost:5173`.

## Build and deploy

```sh
npm run build
```

This creates a static site in `dist/`. Deploy the contents of that directory to any static web host. No Node server or API is needed to serve the built app.

To preview the production build locally:

```sh
npm run preview
```

## Commands

| Command | Description |
| --- | --- |
| `npm run dev` | Start the Vite development server |
| `npm run build` | Build the static production site in `dist/` |
| `npm run preview` | Preview the static production build |
| `npm run lint` | Type-check the TypeScript project |

## Tech stack

React, TypeScript, and Vite.

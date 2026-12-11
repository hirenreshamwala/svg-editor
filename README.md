# Forma

Forma is a browser based vector editor for creating and editing SVG artwork. It includes editable layers, path tools, templates, SVG code editing, export options, and live collaboration through shared rooms.

## Features

- Draw and edit shapes, text, and Bezier paths.
- Organize artwork with layers and groups.
- Import SVG markup and edit the generated vector elements.
- Export artwork as SVG, PNG, JPG, WebP, or React TSX.
- Collaborate live by sharing a room link.
- Switch between light and dark themes.

## Requirements

- Node.js 20 or newer
- npm

## Run locally

```sh
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). The development command starts the Express and WebSocket server, which serves the Vite app and handles collaboration.

## Collaboration

The default room is `studio`. Add a `room` query parameter to open a different room:

```text
http://localhost:3000/?room=my-project
```

Share the same room URL with collaborators. Room documents are held in server memory, so they reset when the server restarts.

## Commands

| Command | Description |
| --- | --- |
| `npm run dev` | Start the app and collaboration server |
| `npm start` | Start the server |
| `npm run build` | Build the frontend for production |
| `npm run preview` | Preview the Vite production build |
| `npm run lint` | Type-check the TypeScript project |

## Environment

No `.env` file or API key is required to run the editor.

## Tech stack

React, TypeScript, Vite, Express, and WebSockets.

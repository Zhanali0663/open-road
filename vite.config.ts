import { roomsApi } from './server/rooms.ts';

export default {
  base: './',
  // multiplayer rooms while developing; for playing with others see server/host.ts
  plugins: [{ name: 'rooms', configureServer(server) {
    server.middlewares.use((req, res, next) => { if (!roomsApi(req, res)) next(); });
  } }],
  // no automatic reloading: the page changes only when the player reloads it
  server: { hmr: false },
  // old phone browsers: Android 9 comes with one that cannot read newer syntax
  build: { chunkSizeWarningLimit: 10000, target: ['chrome69', 'safari13'], cssTarget: 'chrome69' },
};

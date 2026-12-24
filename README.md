SHUTO EDENFALL — Cities in Motion
=================================

Open index.html (or dist/shuto-edenfall.html) in a current Chrome, Edge or mobile browser.
No install, server, network connection, CDN or API key is needed. Everything
(Three.js, addons, MP4 muxer, world, cars, audio and UI) is bundled in the file.

WHAT IS IN IT
- 26.0 s directed film with 8 shots and a live cover frame at 17.707 s.
- Two cities: San Francisco (golden hour to nightfall) and Tokyo (midnight to first light).
- Four selectable cars with independent paint, handling and body styles.
- Auto day/night cycle in both the film and free drive (or force Day / Night).
- Free drive with WASD/arrows, Space handbrake, R restart and C camera
  (Chase, Side, Front, Hood). In San Francisco the launch gap is a real jump.
- 4K60 export: the film is rendered frame by frame at 3840x2160 and encoded to
  MP4 with WebCodecs (H.264 where available, otherwise VP9/AV1 in MP4).
  Keep the tab in the foreground during export. Hardware-accelerated browsers
  are strongly recommended.

CONTROLS
Cover:      Enter = play film, selectors for city / car / time.
Film:       Space = play/pause, Left/Right = step, Home = start, M = sound, Esc = cover.
Drive:      W/S or Up/Down = throttle/brake, A/D or Left/Right = steer,
            Space = handbrake, C = camera, T = time mode, R = restart, M = sound.
Touch:      On phones and tablets, hold the on-screen arrows to steer, GAS for
            throttle, BRAKE to slow down and HAND for the handbrake. Tap CAM to
            change camera. Works in portrait and landscape.
Export:     Export 4K60 button (film bar or cover) -> Start 4K60 Export.

NOTES
- The supplied Models/Hypercar.glb, CableCar.glb, Skywalk.glb and ShotPath.csv
  were not present in the repository, so the car, cable car, skywalk, city and
  path timing are generated in code with the dimensions and shot timing from the
  brief. No external images, fonts, models or audio are loaded.
- WebCodecs 4K60 export needs a current desktop Chrome or Edge. The page reports
  a clear message if WebCodecs or the required encoder is unavailable.

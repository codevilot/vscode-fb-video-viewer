# Changelog

## 0.0.1 — 2026-05-11

Initial release.

- Custom editor for `*.fb` files (`fbVideoViewer.viewer`).
- Schema-less FlatBuffer parser with three framing strategies and per-slot vtable probing.
- ROS2 `sensor_msgs/CompressedImage` CDR decoder; JPEG SOI/EOI fallback.
- Webview player: timeline scrubber, play/pause, frame metadata sidebar, keyboard controls.
- LRU frame cache and prefetch from the webview side; full buffer retained only on the host.

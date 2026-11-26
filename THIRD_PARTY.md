# Third-party notices

## QR Code Generator for JavaScript

- File: `apps/panel/public/vendor/qrcode.js`
- Author: Kazuhiko Arase
- Source: https://github.com/kazuhikoarase/qrcode-generator
- License: MIT

The file is vendored unchanged (its MIT header is preserved) and is used only in the panel browser to render a QR code for the local `vless://` link. It performs no network requests and never receives the link from a server.

The edge Worker remains dependency-free.

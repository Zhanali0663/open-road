// Where the room requests go. In a browser: the computer that served the page. In the phone app: the phone's
// own room server. After joining somebody else's room by its code: their device, named in ?at=.
export const inApp = location.hostname === 'app.local';
export const own = inApp ? 'http://127.0.0.1:8080/api/' : './api/';
const at = new URLSearchParams(location.search).get('at');
export const rooms = at && /^\d+\.\d+\.\d+\.\d+:\d+$/.test(at) ? `http://${at}/api/` : own;

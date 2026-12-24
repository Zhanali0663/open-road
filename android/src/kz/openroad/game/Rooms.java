package kz.openroad.game;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.*;
import java.util.concurrent.*;
import java.util.regex.*;

/** The phone's own room server: the same requests and answers as server/rooms.ts. Plain Java, so it can be tried on a computer. */
public class Rooms {
    public static final int PORT = 8080;
    private static final String LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    private static final Pattern NEAR = Pattern.compile("https://app\\.local|http://(localhost|(127|10|192\\.168|172\\.(1[6-9]|2\\d|3[01]))\\.[\\d.]+)(:\\d+)?");
    private static final Pattern RACE = Pattern.compile("\"g\":\"([^\"]*)\"");
    private static final int[] PORTS = { 8080, 5173 };          // the phone or the computer's game, and its development server

    private static class Player {
        final int id; final String key = token(); final boolean host; volatile String state;
        final BlockingQueue<String> out = new LinkedBlockingQueue<>();
        Player(int id, boolean host) { this.id = id; this.host = host; }
    }
    private static class Room { final Map<String, Player> players = new LinkedHashMap<>(); int next = 1; final String host = token(); }

    private final Map<String, Room> rooms = new HashMap<>();
    private static final SecureRandom random = new SecureRandom();
    private final ExecutorService work = Executors.newCachedThreadPool();

    private static String token() { return Long.toHexString(random.nextLong()) + Long.toHexString(random.nextLong()); }

    public void start() throws IOException {
        ServerSocket server = new ServerSocket();
        server.setReuseAddress(true);
        server.bind(new InetSocketAddress(PORT));
        work.execute(() -> {
            while (!server.isClosed()) {
                try { Socket s = server.accept(); work.execute(() -> serve(s)); } catch (IOException e) { return; }
            }
        });
    }

    private static String line(InputStream in) throws IOException {
        StringBuilder b = new StringBuilder();
        for (int c = in.read(); c >= 0 && c != '\n'; c = in.read()) { if (c != '\r') b.append((char) c); if (b.length() > 4000) throw new IOException("long"); }
        return b.toString();
    }

    private void serve(Socket socket) {
        try (Socket s = socket) {
            s.setSoTimeout(10000);
            InputStream in = new BufferedInputStream(s.getInputStream());
            OutputStream out = s.getOutputStream();
            String[] first = line(in).split(" ");
            if (first.length < 2) return;
            String origin = null; int length = 0;
            for (String h = line(in); !h.isEmpty(); h = line(in)) {
                String low = h.toLowerCase(Locale.ROOT);
                if (low.startsWith("origin:")) origin = h.substring(7).trim();
                if (low.startsWith("content-length:")) length = Integer.parseInt(h.substring(15).trim());
            }
            if (length < 0 || length > 2000) return;       // the same limit as in server/rooms.ts
            byte[] body = new byte[length];
            new DataInputStream(in).readFully(body);
            URI uri = URI.create(first[1]);
            Map<String, String> q = new HashMap<>();
            if (uri.getRawQuery() != null) for (String pair : uri.getRawQuery().split("&")) {
                String[] kv = pair.split("=", 2);
                q.put(kv[0], kv.length > 1 ? URLDecoder.decode(kv[1], "UTF-8") : "");
            }
            String cors = origin != null && NEAR.matcher(origin).matches() ? "Access-Control-Allow-Origin: " + origin + "\r\n" : "";
            handle(uri.getPath(), first[0], q, new String(body, StandardCharsets.UTF_8), out, cors);
        } catch (Exception e) {
            // a player who left, or a request that made no sense
        }
    }

    private static void reply(OutputStream out, String cors, int code, String json) throws IOException {
        byte[] b = json.getBytes(StandardCharsets.UTF_8);
        out.write(("HTTP/1.1 " + code + " OK\r\n" + cors + "Content-Type: application/json\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Length: " + b.length + "\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
        out.write(b);
        out.flush();
    }

    private void handle(String path, String method, Map<String, String> q, String body, OutputStream out, String cors) throws Exception {
        String code = q.getOrDefault("room", "").toUpperCase(Locale.ROOT);
        boolean post = method.equals("POST");
        if (path.equals("/api/info")) { reply(out, cors, 200, "{\"addresses\":[]}"); return; }
        if (path.equals("/api/find")) {
            String at = find(code);
            reply(out, cors, at == null ? 404 : 200, at == null ? "{}" : "{\"host\":\"" + at + "\"}");
            return;
        }
        if (path.equals("/api/create") && post) {
            String fresh; Room r = new Room();
            synchronized (rooms) {
                if (rooms.size() >= 20) rooms.values().removeIf(old -> old.players.isEmpty());
                do {
                    StringBuilder b = new StringBuilder();
                    for (int i = 0; i < 5; i++) b.append(LETTERS.charAt(random.nextInt(LETTERS.length())));
                    fresh = b.toString();
                } while (rooms.containsKey(fresh));
                rooms.put(fresh, r);
            }
            reply(out, cors, 200, "{\"room\":\"" + fresh + "\",\"host\":\"" + r.host + "\"}");
            return;
        }
        Room room;
        synchronized (rooms) { room = rooms.get(code); }
        if (room == null) { reply(out, cors, 404, "{}"); return; }
        if (path.equals("/api/room")) { synchronized (rooms) { reply(out, cors, 200, "{\"players\":" + room.players.size() + "}"); } }
        else if (path.equals("/api/events")) events(room, q.getOrDefault("host", ""), out, cors);
        else if (path.equals("/api/state") && post) {
            synchronized (rooms) {
                Player me = room.players.get(q.getOrDefault("key", ""));
                if (me == null) { reply(out, cors, 410, "{}"); return; }
                if (!body.startsWith("{") || !body.endsWith("}") || body.indexOf('\n') >= 0) { reply(out, cors, 400, "{}"); return; }
                me.state = body;
                for (Player p : room.players.values()) if (p != me) p.out.add("{\"id\":" + me.id + ",\"state\":" + body + "}");
            }
            reply(out, cors, 204, "");
        } else if (path.equals("/api/start") && post) {
            String race = q.getOrDefault("race", "");
            int answer = 204;
            synchronized (rooms) {
                Player me = room.players.get(q.getOrDefault("key", ""));
                if (me == null || !me.host) answer = 403;
                else {
                    StringBuilder racers = new StringBuilder();
                    for (Player p : room.players.values()) {
                        Matcher m = p.state == null ? null : RACE.matcher(p.state);
                        if (race.isEmpty() || !race.matches("[\\w-]+") || m == null || !m.find() || !m.group(1).equals(race)) answer = 409;
                        racers.append(racers.length() == 0 ? "" : ",").append(p.id);
                    }
                    int slot = 0;
                    if (answer == 204) for (Player p : room.players.values())
                        p.out.add("{\"start\":\"" + race + "\",\"slot\":" + slot++ + ",\"racers\":[" + racers + "]}");
                }
            }
            reply(out, cors, answer, "");
        } else reply(out, cors, 404, "{}");
    }

    /** One player's stream of the others, open for as long as they stay in the room. */
    private void events(Room room, String hostToken, OutputStream out, String cors) throws Exception {
        Player me;
        synchronized (rooms) {
            if (room.players.size() >= 8) { reply(out, cors, 503, "{}"); return; }
            me = new Player(room.next++, hostToken.equals(room.host));
            me.out.add("{\"key\":\"" + me.key + "\",\"host\":" + me.host + "}");
            for (Player p : room.players.values()) if (p.state != null) me.out.add("{\"id\":" + p.id + ",\"state\":" + p.state + "}");
            room.players.put(me.key, me);
        }
        try {
            out.write(("HTTP/1.1 200 OK\r\n" + cors + "Content-Type: text/event-stream\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
            out.flush();
            while (true) {
                String data = me.out.poll(3, TimeUnit.SECONDS);
                out.write((data == null ? ": \n\n" : "data: " + data + "\n\n").getBytes(StandardCharsets.UTF_8));
                out.flush();
            }
        } finally {
            synchronized (rooms) {
                room.players.remove(me.key);
                for (Player p : room.players.values()) p.out.add("{\"left\":" + me.id + "}");
            }
        }
    }

    /** Asks every address of the networks this device is on who has the room with this code. */
    private String find(String code) throws Exception {
        if (!code.matches("[A-Z0-9]{5}")) return null;
        List<String> targets = new ArrayList<>();
        for (NetworkInterface net : Collections.list(NetworkInterface.getNetworkInterfaces())) {
            if (!net.isUp() || net.isLoopback() || net.getName().matches("(rmnet|ccmni|tun|dummy|p2p).*")) continue;
            for (InetAddress a : Collections.list(net.getInetAddresses())) {
                if (!(a instanceof Inet4Address) || !a.isSiteLocalAddress()) continue;
                String base = a.getHostAddress().substring(0, a.getHostAddress().lastIndexOf('.') + 1);
                for (int i = 1; i < 255; i++) for (int port : PORTS) targets.add(base + i + ":" + port);
            }
        }
        ExecutorService pool = Executors.newFixedThreadPool(96);
        CompletionService<String> done = new ExecutorCompletionService<>(pool);
        for (String at : targets) done.submit(() -> has(at, code) ? at : null);
        try {
            for (int i = 0; i < targets.size(); i++) { String at = done.take().get(); if (at != null) return at; }
            return null;
        } finally { pool.shutdownNow(); }
    }

    private static boolean has(String at, String code) {
        String[] a = at.split(":");
        try (Socket s = new Socket()) {
            s.connect(new InetSocketAddress(a[0], Integer.parseInt(a[1])), 700);
            s.setSoTimeout(1500);
            s.getOutputStream().write(("GET /api/room?room=" + code + " HTTP/1.1\r\nHost: " + at + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
            InputStream in = s.getInputStream();
            String status = line(in);
            for (String h = line(in); !h.isEmpty(); h = line(in)) { /* headers */ }
            byte[] start = new byte[12];
            int n = in.read(start);
            return status.contains(" 200") && n > 0 && new String(start, 0, n, StandardCharsets.US_ASCII).contains("players");
        } catch (Exception e) { return false; }
    }

    /** For trying the server on a computer. */
    public static void main(String[] args) throws Exception { new Rooms().start(); Thread.sleep(Long.MAX_VALUE); }
}

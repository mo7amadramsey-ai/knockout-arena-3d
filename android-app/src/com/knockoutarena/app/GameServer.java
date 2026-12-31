package com.knockoutarena.app;

import android.content.Context;
import android.content.res.AssetManager;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Fully self-contained offline HTTP + RFC 6455 WebSocket server + 60Hz authoritative
 * 3D multiplayer game engine running directly inside the Android phone (Hotspot LAN).
 */
public class GameServer {
    public static final int DEFAULT_PORT = 3000;

    // Arena constants (matched identically in main.js)
    private static final double INNER_R = 7.4;
    private static final double MIDDLE_R = 10.9;
    private static final double OUTER_R = 14.4;
    private static final double[][] BUMPERS = {
            {4.9, 0.0, 0.92},
            {-2.45, 4.24, 0.92},
            {-2.45, -4.24, 0.92}
    };
    private static final double SWEEPER_HEIGHT = 0.62;
    private static final double SWEEPER_HALF_THICK = 0.34;
    private static final double PLAYER_BASE_R = 0.66;
    private static final double KILL_Y = -5.5;
    private static final double GRAVITY = -28.0;
    private static final double JUMP_VEL = 11.4;
    private static final double MOVE_SPEED = 8.6;
    private static final double DASH_SPEED = 20.5;
    private static final double DASH_DURATION = 0.21;
    private static final double DASH_COOLDOWN = 1.55;
    private static final double TURBO_DASH_COOLDOWN = 0.32;
    private static final double CROWN_GOAL = 30.0;
    private static final int TARGET_SCORE = 10;

    private static final String[][] PALETTE = {
            {"coral", "مرجاني", "#ff6b57"},
            {"teal", "فيروزي", "#14b8a6"},
            {"amber", "عنبر", "#f59e0b"},
            {"cobalt", "نيلي", "#3b82f6"},
            {"lime", "ليموني", "#84cc16"},
            {"rose", "وردي", "#f43f5e"},
            {"sky", "سماوي", "#0ea5e9"},
            {"emerald", "زمردي", "#10b981"}
    };

    private static final String[] HATS = {"none", "tarboosh", "crown", "cap", "horns", "headphones", "halo"};
    private static final String[] BOT_NAMES = {
            "البطل ⚡", "صاروخ 🚀", "زعيم الدفع", "نجم الساحة",
            "المشاغب", "صقر الجنوب", "برق", "أسد"
    };
    private static final String[] POWERUP_TYPES = {"mega", "shield", "turbo"};
    private static final Set<String> ALLOWED_EMOTES = new HashSet<>();
    static {
        Collections.addAll(ALLOWED_EMOTES, "😂", "🔥", "😎", "😱", "👏", "💀");
    }

    private final AssetManager assets;
    private final int port;
    private final Random rng = new Random();
    private final AtomicInteger nextClientId = new AtomicInteger(1);
    private final AtomicInteger nextBotId = new AtomicInteger(1);
    private final AtomicInteger nextPickupId = new AtomicInteger(1);

    private ServerSocket serverSocket;
    private ExecutorService clientPool;
    private ScheduledExecutorService gameLoop;
    private volatile boolean running = false;

    private final Map<String, WsSession> sessions = new ConcurrentHashMap<>();
    private final Map<String, Player> players = new ConcurrentHashMap<>();
    private final List<Pickup> pickups = new ArrayList<>();
    private final List<JSONObject> events = new ArrayList<>();
    private final Object stateLock = new Object();

    // Game state
    private String phase = "lobby"; // lobby | countdown | playing | roundEnd | matchEnd
    private String mode = "elimination"; // elimination | crown
    private boolean sweeperEnabled = true;
    private String hostId = null;
    private int round = 0;
    private double countdownTimer = 0;
    private double roundTime = 0;
    private double roundEndTimer = 0;
    private String lastWinnerId = null;
    private String lastWinnerName = "";
    private String lastWinnerReason = "";

    private String outerRing = "solid";
    private String middleRing = "solid";
    private double sweeperAngle = 0;
    private double sweeperSpeed = 0.72;
    private double sweeperLength = MIDDLE_R - 0.1;

    private boolean crownActive = false;
    private String crownHolderId = null;
    private double crownX = 0, crownY = 1.6, crownZ = 0, crownStealLock = 0;
    private double pickupTimer = 5.0;
    private long lastTickNanos = 0;

    public GameServer(Context context, int port) {
        this.assets = context.getAssets();
        this.port = port;
    }

    public int getPort() {
        return port;
    }

    public boolean isRunning() {
        return running;
    }

    public synchronized void start() throws IOException {
        if (running) return;
        serverSocket = new ServerSocket(port, 50, InetAddress.getByName("0.0.0.0"));
        running = true;
        clientPool = Executors.newCachedThreadPool();
        gameLoop = Executors.newScheduledThreadPool(2);
        lastTickNanos = System.nanoTime();

        clientPool.execute(this::acceptLoop);
        gameLoop.scheduleAtFixedRate(this::tickSafe, 16, 16, TimeUnit.MILLISECONDS);
        gameLoop.scheduleAtFixedRate(this::broadcastSafe, 33, 33, TimeUnit.MILLISECONDS);
    }

    public synchronized void stop() {
        running = false;
        try { if (serverSocket != null) serverSocket.close(); } catch (Exception ignored) {}
        for (WsSession s : sessions.values()) s.close();
        sessions.clear();
        if (gameLoop != null) gameLoop.shutdownNow();
        if (clientPool != null) clientPool.shutdownNow();
        synchronized (stateLock) {
            players.clear();
            pickups.clear();
            events.clear();
            phase = "lobby";
            hostId = null;
        }
    }

    private void acceptLoop() {
        while (running) {
            try {
                Socket sock = serverSocket.accept();
                sock.setTcpNoDelay(true);
                clientPool.execute(() -> handleConnection(sock));
            } catch (IOException e) {
                if (!running) break;
            }
        }
    }

    private void handleConnection(Socket sock) {
        try {
            BufferedInputStream in = new BufferedInputStream(sock.getInputStream());
            OutputStream out = sock.getOutputStream();

            // Read HTTP request headers
            StringBuilder headerBuf = new StringBuilder();
            int prev = -1, curr;
            int headerEnd = 0;
            while ((curr = in.read()) != -1) {
                headerBuf.append((char) curr);
                if (headerBuf.length() > 16384) {
                    sock.close();
                    return;
                }
                if (headerEnd == 0 && curr == '\r') headerEnd = 1;
                else if (headerEnd == 1 && curr == '\n') headerEnd = 2;
                else if (headerEnd == 2 && curr == '\r') headerEnd = 3;
                else if (headerEnd == 3 && curr == '\n') break;
                else headerEnd = (curr == '\r') ? 1 : 0;
                prev = curr;
            }
            if (headerBuf.length() == 0) {
                sock.close();
                return;
            }

            String[] lines = headerBuf.toString().split("\r\n");
            if (lines.length == 0) {
                sock.close();
                return;
            }
            String[] reqParts = lines[0].split(" ");
            if (reqParts.length < 2) {
                sock.close();
                return;
            }
            String rawPath = reqParts[1];
            int qIdx = rawPath.indexOf('?');
            String path = qIdx >= 0 ? rawPath.substring(0, qIdx) : rawPath;

            // Check WebSocket upgrade
            String wsKey = null;
            for (int i = 1; i < lines.length; i++) {
                int c = lines[i].indexOf(':');
                if (c > 0) {
                    String k = lines[i].substring(0, c).trim().toLowerCase(Locale.US);
                    if (k.equals("sec-websocket-key")) {
                        wsKey = lines[i].substring(c + 1).trim();
                    }
                }
            }

            if (path.equals("/ws") && wsKey != null) {
                handleWebSocket(sock, in, out, wsKey);
                return;
            }

            // REST API: /api/info
            if (path.equals("/api/info")) {
                byte[] body = buildNetworkInfoJson().toString().getBytes(StandardCharsets.UTF_8);
                writeHttpResponse(out, "200 OK", "application/json; charset=utf-8", body);
                sock.close();
                return;
            }

            // Static file from assets/public
            if (path.equals("/") || path.isEmpty()) path = "/index.html";
            if (path.contains("..")) {
                writeHttpResponse(out, "403 Forbidden", "text/plain", "Forbidden".getBytes(StandardCharsets.UTF_8));
                sock.close();
                return;
            }
            String assetPath = "public" + path;
            byte[] data = readAsset(assetPath);
            if (data == null) {
                writeHttpResponse(out, "404 Not Found", "text/plain", "Not Found".getBytes(StandardCharsets.UTF_8));
            } else {
                writeHttpResponse(out, "200 OK", getMimeType(path), data);
            }
            sock.close();
        } catch (Exception e) {
            try { sock.close(); } catch (Exception ignored) {}
        }
    }

    private byte[] readAsset(String assetPath) {
        try (InputStream is = assets.open(assetPath);
             ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = is.read(buf)) != -1) bos.write(buf, 0, n);
            return bos.toByteArray();
        } catch (IOException e) {
            return null;
        }
    }

    private String getMimeType(String path) {
        String p = path.toLowerCase(Locale.US);
        if (p.endsWith(".html")) return "text/html; charset=utf-8";
        if (p.endsWith(".css")) return "text/css; charset=utf-8";
        if (p.endsWith(".js") || p.endsWith(".mjs")) return "application/javascript; charset=utf-8";
        if (p.endsWith(".json")) return "application/json; charset=utf-8";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".jpg") || p.endsWith(".jpeg")) return "image/jpeg";
        if (p.endsWith(".ico")) return "image/x-icon";
        return "application/octet-stream";
    }

    private void writeHttpResponse(OutputStream out, String status, String contentType, byte[] body) throws IOException {
        String headers = "HTTP/1.1 " + status + "\r\n" +
                "Content-Type: " + contentType + "\r\n" +
                "Content-Length: " + body.length + "\r\n" +
                "Cache-Control: no-cache\r\n" +
                "Access-Control-Allow-Origin: *\r\n" +
                "Connection: close\r\n\r\n";
        out.write(headers.getBytes(StandardCharsets.US_ASCII));
        out.write(body);
        out.flush();
    }

    // ─── RFC 6455 WebSocket ─────────────────────────────────────────────────
    private void handleWebSocket(Socket sock, InputStream in, OutputStream out, String wsKey) throws Exception {
        String magic = wsKey + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
        MessageDigest sha1 = MessageDigest.getInstance("SHA-1");
        String accept = Base64.encodeToString(sha1.digest(magic.getBytes(StandardCharsets.UTF_8)), Base64.NO_WRAP);

        String resp = "HTTP/1.1 101 Switching Protocols\r\n" +
                "Upgrade: websocket\r\n" +
                "Connection: Upgrade\r\n" +
                "Sec-WebSocket-Accept: " + accept + "\r\n\r\n";
        out.write(resp.getBytes(StandardCharsets.US_ASCII));
        out.flush();

        String clientId = "p_" + nextClientId.getAndIncrement();
        WsSession session = new WsSession(clientId, sock, out);
        sessions.put(clientId, session);

        // Send welcome
        JSONObject welcome = new JSONObject();
        welcome.put("id", clientId);
        welcome.put("arena", buildArenaJson());
        welcome.put("palette", buildPaletteJson());
        welcome.put("hats", buildHatsJson());
        session.sendEvent("welcome", welcome);

        try {
            while (running && !sock.isClosed()) {
                String msg = readWsTextFrame(in, out);
                if (msg == null) break;
                handleClientMessage(session, msg);
            }
        } catch (Exception ignored) {
        } finally {
            sessions.remove(clientId);
            session.close();
            synchronized (stateLock) {
                Player p = players.remove(clientId);
                if (p != null) {
                    if (clientId.equals(crownHolderId)) dropCrown();
                    emitFx("leave", new JSONObject().put("name", p.name));
                    ensureHost();
                    if (countHumans() == 0) returnToLobby();
                }
            }
        }
    }

    private String readWsTextFrame(InputStream in, OutputStream out) throws IOException {
        while (true) {
            int b1 = in.read();
            if (b1 == -1) return null;
            int opcode = b1 & 0x0F;
            int b2 = in.read();
            if (b2 == -1) return null;
            boolean masked = (b2 & 0x80) != 0;
            long len = b2 & 0x7F;
            if (len == 126) {
                len = ((readByte(in) & 0xFF) << 8) | (readByte(in) & 0xFF);
            } else if (len == 127) {
                len = 0;
                for (int i = 0; i < 8; i++) len = (len << 8) | (readByte(in) & 0xFF);
            }
            if (len > 65536) return null;
            byte[] mask = new byte[4];
            if (masked) readFully(in, mask);
            byte[] payload = new byte[(int) len];
            readFully(in, payload);
            if (masked) {
                for (int i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
            }
            if (opcode == 0x8) return null; // Close
            if (opcode == 0x9) { // Ping -> Pong
                synchronized (out) {
                    out.write(0x8A);
                    out.write(payload.length);
                    out.write(payload);
                    out.flush();
                }
                continue;
            }
            if (opcode == 0xA) continue; // Pong
            if (opcode == 0x1) return new String(payload, StandardCharsets.UTF_8);
        }
    }

    private int readByte(InputStream in) throws IOException {
        int b = in.read();
        if (b == -1) throw new EOFException();
        return b;
    }

    private void readFully(InputStream in, byte[] buf) throws IOException {
        int off = 0;
        while (off < buf.length) {
            int n = in.read(buf, off, buf.length - off);
            if (n == -1) throw new EOFException();
            off += n;
        }
    }

    private static class WsSession {
        final String id;
        final Socket sock;
        final OutputStream out;

        WsSession(String id, Socket sock, OutputStream out) {
            this.id = id;
            this.sock = sock;
            this.out = out;
        }

        void sendEvent(String eventName, Object data) {
            try {
                JSONObject env = new JSONObject();
                env.put("e", eventName);
                env.put("d", data);
                sendRawText(env.toString());
            } catch (Exception ignored) {}
        }

        void sendRawText(String text) {
            try {
                byte[] data = text.getBytes(StandardCharsets.UTF_8);
                int len = data.length;
                synchronized (out) {
                    if (sock.isClosed()) return;
                    out.write(0x81);
                    if (len <= 125) {
                        out.write(len);
                    } else if (len <= 65535) {
                        out.write(126);
                        out.write((len >> 8) & 0xFF);
                        out.write(len & 0xFF);
                    } else {
                        out.write(127);
                        for (int i = 7; i >= 0; i--) out.write((len >> (8 * i)) & 0xFF);
                    }
                    out.write(data);
                    out.flush();
                }
            } catch (Exception ignored) {
                close();
            }
        }

        void close() {
            try { sock.close(); } catch (Exception ignored) {}
        }
    }

    // ─── Client Messages ────────────────────────────────────────────────────
    private void handleClientMessage(WsSession session, String raw) {
        try {
            JSONObject env = new JSONObject(raw);
            String ev = env.optString("e", "");
            Object dataObj = env.opt("d");

            synchronized (stateLock) {
                String id = session.id;
                switch (ev) {
                    case "join": {
                        JSONObject d = dataObj instanceof JSONObject ? (JSONObject) dataObj : new JSONObject();
                        Player p = players.get(id);
                        if (p == null) {
                            p = createPlayer(id, d.optString("name", "لاعب"), d.optString("color", ""), d.optString("hat", "none"), false);
                            double[] spot = pickSpawnSpot(players.size(), Math.max(4, players.size() + 1));
                            p.x = spot[0];
                            p.z = spot[1];
                            p.yaw = spot[2];
                            if (phase.equals("countdown")) {
                                p.spectating = false;
                                p.alive = true;
                            }
                            players.put(id, p);
                            ensureHost();
                            emitFx("join", new JSONObject().put("name", p.name).put("color", p.color));
                        } else {
                            p.name = sanitizeName(d.optString("name", p.name));
                            String c = d.optString("color", "");
                            if (isValidColor(c)) p.color = c;
                            String h = d.optString("hat", "");
                            if (isValidHat(h)) p.hat = h;
                        }
                        JSONObject joined = new JSONObject();
                        joined.put("id", id);
                        joined.put("hostId", hostId == null ? JSONObject.NULL : hostId);
                        session.sendEvent("joined", joined);
                        break;
                    }
                    case "input": {
                        Player p = players.get(id);
                        if (p == null || p.isBot || !(dataObj instanceof JSONObject)) return;
                        JSONObject d = (JSONObject) dataObj;
                        p.ix = Math.max(-1, Math.min(1, d.optDouble("ix", 0)));
                        p.iz = Math.max(-1, Math.min(1, d.optDouble("iz", 0)));
                        if (d.optBoolean("jump", false)) p.jumpQueued = true;
                        if (d.optBoolean("dash", false)) p.dashQueued = true;
                        break;
                    }
                    case "setMode": {
                        if (!isHost(id)) return;
                        String m = String.valueOf(dataObj);
                        if (m.equals("elimination") || m.equals("crown")) mode = m;
                        break;
                    }
                    case "setSweeper": {
                        if (!isHost(id)) return;
                        sweeperEnabled = Boolean.TRUE.equals(dataObj) || "true".equals(String.valueOf(dataObj));
                        break;
                    }
                    case "addBot": {
                        if (!isHost(id)) return;
                        addBot();
                        break;
                    }
                    case "removeBot": {
                        if (!isHost(id)) return;
                        removeBot();
                        break;
                    }
                    case "startGame": {
                        if (!isHost(id)) return;
                        startNewMatch();
                        break;
                    }
                    case "returnLobby": {
                        if (!isHost(id)) return;
                        returnToLobby();
                        break;
                    }
                    case "quickEmote": {
                        Player p = players.get(id);
                        if (p == null) return;
                        String emoji = String.valueOf(dataObj);
                        if (ALLOWED_EMOTES.contains(emoji)) {
                            emitFx("emote", new JSONObject().put("id", id).put("emoji", emoji));
                        }
                        break;
                    }
                }
            }
        } catch (Exception ignored) {}
    }

    private boolean isHost(String id) {
        return hostId == null || hostId.equals(id);
    }

    // ─── Network / Hotspot IP Detection ─────────────────────────────────────
    public static List<NetAddr> detectLocalUrls(int port) {
        List<NetAddr> list = new ArrayList<>();
        try {
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            while (ifaces != null && ifaces.hasMoreElements()) {
                NetworkInterface ni = ifaces.nextElement();
                if (!ni.isUp() || ni.isLoopback()) continue;
                Enumeration<InetAddress> addrs = ni.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress addr = addrs.nextElement();
                    if (!(addr instanceof Inet4Address) || addr.isLoopbackAddress()) continue;
                    String ip = addr.getHostAddress();
                    if (ip == null) continue;
                    list.add(new NetAddr(ni.getName(), ip, "http://" + ip + ":" + port, scoreInterface(ni.getName(), ip)));
                }
            }
        } catch (Exception ignored) {}
        Collections.sort(list, Comparator.comparingInt((NetAddr a) -> a.score).reversed());
        if (list.isEmpty()) {
            list.add(new NetAddr("local", "127.0.0.1", "http://127.0.0.1:" + port, 0));
        }
        return list;
    }

    private static int scoreInterface(String name, String ip) {
        String n = name == null ? "" : name.toLowerCase(Locale.US);
        int s = 0;
        if (ip.startsWith("192.168.43.")) s += 120; // Android hotspot
        if (ip.startsWith("192.168.137.")) s += 110; // Windows hotspot
        if (ip.startsWith("172.20.10.")) s += 110; // iOS hotspot
        if (ip.startsWith("192.168.")) s += 40;
        if (ip.startsWith("10.")) s += 25;
        if (n.contains("ap") || n.contains("swlan") || n.contains("hotspot") || n.contains("tether")) s += 55;
        if (n.contains("wlan")) s += 30;
        if (n.contains("rmnet") || n.contains("ccmni") || n.contains("tun") || n.contains("dummy")) s -= 100;
        return s;
    }

    public static class NetAddr {
        public final String name;
        public final String ip;
        public final String url;
        public final int score;

        NetAddr(String name, String ip, String url, int score) {
            this.name = name;
            this.ip = ip;
            this.url = url;
            this.score = score;
        }
    }

    private JSONObject buildNetworkInfoJson() throws Exception {
        List<NetAddr> urls = detectLocalUrls(port);
        NetAddr primary = urls.get(0);
        JSONArray arr = new JSONArray();
        for (NetAddr u : urls) {
            JSONObject o = new JSONObject();
            o.put("name", u.name);
            o.put("ip", u.ip);
            o.put("url", u.url);
            arr.put(o);
        }
        JSONObject info = new JSONObject();
        info.put("port", port);
        info.put("primaryUrl", primary.url);
        info.put("primaryIp", primary.ip);
        info.put("urls", arr);
        info.put("arena", buildArenaJson());
        info.put("palette", buildPaletteJson());
        info.put("hats", buildHatsJson());
        return info;
    }

    private JSONObject buildArenaJson() throws Exception {
        JSONObject a = new JSONObject();
        a.put("innerRadius", INNER_R);
        a.put("middleRadius", MIDDLE_R);
        a.put("outerRadius", OUTER_R);
        return a;
    }

    private JSONArray buildPaletteJson() throws Exception {
        JSONArray arr = new JSONArray();
        for (String[] p : PALETTE) {
            JSONObject o = new JSONObject();
            o.put("id", p[0]);
            o.put("name", p[1]);
            o.put("hex", p[2]);
            arr.put(o);
        }
        return arr;
    }

    private JSONArray buildHatsJson() {
        JSONArray arr = new JSONArray();
        for (String h : HATS) arr.put(h);
        return arr;
    }

    // ─── Game State Helpers ─────────────────────────────────────────────────
    private static class Player {
        String id, name, color, hat;
        boolean isBot;
        int score, kos, wins;
        double crownTime;
        double x, y = 0.4, z, vx, vy, vz, yaw;
        boolean grounded = true, alive = true, spectating = false;
        double coyoteTimer, respawnTimer;
        double dashTimer, dashCd;
        double megaTimer, shieldTimer, turboTimer, stunTimer, hitFlash;
        String lastHitBy;
        double lastHitTimer;
        double ix, iz;
        boolean jumpQueued, dashQueued;
        double botTimer, botAngleOffset;
    }

    private static class Pickup {
        int id;
        String type;
        double x, z, age;
    }

    private Player createPlayer(String id, String name, String color, String hat, boolean isBot) {
        Player p = new Player();
        p.id = id;
        p.name = sanitizeName(name);
        p.color = isValidColor(color) ? color : PALETTE[players.size() % PALETTE.length][2];
        p.hat = isValidHat(hat) ? hat : "none";
        p.isBot = isBot;
        p.spectating = phase.equals("playing");
        p.botTimer = rng.nextDouble() * 0.5;
        p.botAngleOffset = (rng.nextDouble() - 0.5) * 0.8;
        return p;
    }

    private boolean isValidColor(String hex) {
        for (String[] c : PALETTE) if (c[2].equals(hex)) return true;
        return false;
    }

    private boolean isValidHat(String hat) {
        for (String h : HATS) if (h.equals(hat)) return true;
        return false;
    }

    private String sanitizeName(String s) {
        if (s == null) return "لاعب";
        String clean = s.replaceAll("[\\r\\n\\t<>]", "").trim();
        if (clean.isEmpty()) return "لاعب";
        return clean.length() > 16 ? clean.substring(0, 16) : clean;
    }

    private void emitFx(String type, JSONObject payload) {
        try {
            payload.put("type", type);
            events.add(payload);
        } catch (Exception ignored) {}
    }

    private double getActiveRadius() {
        if (middleRing.equals("fallen")) return INNER_R;
        if (outerRing.equals("fallen")) return MIDDLE_R;
        return OUTER_R;
    }

    private int countHumans() {
        int c = 0;
        for (Player p : players.values()) if (!p.isBot) c++;
        return c;
    }

    private void ensureHost() {
        if (hostId != null) {
            Player h = players.get(hostId);
            if (h != null && !h.isBot) return;
        }
        hostId = null;
        for (Player p : players.values()) {
            if (!p.isBot) { hostId = p.id; return; }
        }
    }

    private double[] pickSpawnSpot(int index, int total) {
        double angle = (index / (double) Math.max(1, total)) * Math.PI * 2.0 + 0.35;
        double dist = Math.min(7.2, Math.max(4.6, getActiveRadius() - 2.8));
        double x = Math.cos(angle) * dist;
        double z = Math.sin(angle) * dist;
        for (double[] b : BUMPERS) {
            double dx = x - b[0], dz = z - b[1];
            double d = Math.hypot(dx, dz);
            if (d < b[2] + 1.5) {
                double push = (b[2] + 1.65) / (d == 0 ? 1 : d);
                x = b[0] + dx * push;
                z = b[1] + dz * push;
            }
        }
        return new double[]{x, z, Math.atan2(-x, -z)};
    }

    private void addBot() {
        if (players.size() >= 8) return;
        int num = nextBotId.getAndIncrement();
        String id = "bot_" + num;
        Set<String> used = new HashSet<>();
        for (Player p : players.values()) used.add(p.color);
        String color = PALETTE[rng.nextInt(PALETTE.length)][2];
        for (String[] c : PALETTE) {
            if (!used.contains(c[2])) { color = c[2]; break; }
        }
        String name = BOT_NAMES[(num - 1) % BOT_NAMES.length];
        String hat = HATS[1 + rng.nextInt(HATS.length - 1)];
        Player bot = createPlayer(id, name, color, hat, true);
        double[] spot = pickSpawnSpot(players.size(), Math.max(4, players.size() + 1));
        bot.x = spot[0];
        bot.z = spot[1];
        bot.yaw = spot[2];
        if (phase.equals("playing") || phase.equals("countdown")) {
            bot.spectating = false;
            bot.alive = true;
        }
        players.put(id, bot);
        try { emitFx("join", new JSONObject().put("name", bot.name).put("color", bot.color)); } catch (Exception ignored) {}
    }

    private void removeBot() {
        String victim = null;
        for (Player p : players.values()) if (p.isBot) victim = p.id;
        if (victim != null) {
            if (victim.equals(crownHolderId)) dropCrown();
            players.remove(victim);
        }
    }

    private void dropCrown() {
        crownHolderId = null;
        crownX = 0; crownY = 1.6; crownZ = 0;
        crownStealLock = 0.5;
        emitFx("crownDrop", new JSONObject());
    }

    private void resetPlayersForRound(boolean fullMatchReset) {
        List<Player> all = new ArrayList<>(players.values());
        for (int i = 0; i < all.size(); i++) {
            Player p = all.get(i);
            double[] spot = pickSpawnSpot(i, all.size());
            p.x = spot[0]; p.y = 0.35; p.z = spot[1];
            p.vx = 0; p.vy = 0; p.vz = 0;
            p.yaw = spot[2];
            p.grounded = true; p.coyoteTimer = 0;
            p.alive = true; p.spectating = false;
            p.respawnTimer = 0; p.dashTimer = 0; p.dashCd = 0;
            p.megaTimer = 0; p.shieldTimer = 0; p.turboTimer = 0;
            p.stunTimer = 0; p.hitFlash = 0;
            p.lastHitBy = null; p.lastHitTimer = 0;
            p.crownTime = 0;
            p.jumpQueued = false; p.dashQueued = false;
            if (fullMatchReset) { p.score = 0; p.kos = 0; p.wins = 0; }
        }
    }

    private void startNewMatch() {
        if (players.isEmpty()) return;
        if (players.size() == 1) { addBot(); addBot(); addBot(); }
        round = 1;
        lastWinnerId = null;
        lastWinnerName = "";
        lastWinnerReason = "";
        startRound(true);
    }

    private void startRound(boolean fullMatchReset) {
        outerRing = "solid";
        middleRing = "solid";
        sweeperAngle = rng.nextDouble() * Math.PI * 2.0;
        sweeperSpeed = mode.equals("crown") ? 0.52 : 0.68;
        sweeperLength = MIDDLE_R - 0.1;
        pickups.clear();
        pickupTimer = 4.2;
        roundTime = 0;
        crownActive = mode.equals("crown");
        crownHolderId = null;
        crownX = 0; crownY = 1.6; crownZ = 0; crownStealLock = 0;
        resetPlayersForRound(fullMatchReset);
        phase = "countdown";
        countdownTimer = 3.0;
        try { emitFx("roundStart", new JSONObject().put("round", round).put("mode", mode)); } catch (Exception ignored) {}
    }

    private void returnToLobby() {
        phase = "lobby";
        outerRing = "solid";
        middleRing = "solid";
        pickups.clear();
        crownActive = false;
        crownHolderId = null;
        resetPlayersForRound(false);
    }

    private void spawnPickup() {
        if (pickups.size() >= 2) return;
        double maxR = Math.max(3.0, getActiveRadius() - 2.3);
        double x = 0, z = 0;
        for (int tries = 0; tries < 12; tries++) {
            double a = rng.nextDouble() * Math.PI * 2.0;
            double d = 1.8 + rng.nextDouble() * (maxR - 1.8);
            x = Math.cos(a) * d;
            z = Math.sin(a) * d;
            boolean bad = false;
            for (double[] b : BUMPERS) if (Math.hypot(x - b[0], z - b[1]) < b[2] + 1.1) bad = true;
            if (crownActive && crownHolderId == null && Math.hypot(x, z) < 2.2) bad = true;
            if (!bad) break;
        }
        Pickup pk = new Pickup();
        pk.id = nextPickupId.getAndIncrement();
        pk.type = POWERUP_TYPES[rng.nextInt(POWERUP_TYPES.length)];
        pk.x = x; pk.z = z; pk.age = 0;
        pickups.add(pk);
        try { emitFx("pickupSpawn", new JSONObject().put("kind", pk.type).put("x", x).put("z", z)); } catch (Exception ignored) {}
    }

    private double playerRadius(Player p) {
        return PLAYER_BASE_R * (p.megaTimer > 0 ? 1.42 : 1.0);
    }

    private double playerMass(Player p) {
        return p.megaTimer > 0 ? 2.15 : 1.0;
    }

    // ─── Bot AI ─────────────────────────────────────────────────────────────
    private void updateBotAI(Player p, double dt) {
        if (!p.alive || p.spectating) { p.ix = 0; p.iz = 0; return; }
        p.botTimer -= dt;
        if (p.botTimer <= 0) {
            p.botTimer = 0.25 + rng.nextDouble() * 0.35;
            p.botAngleOffset = (rng.nextDouble() - 0.5) * 0.7;
        }

        double safeR = getActiveRadius() - 1.35;
        double distFromCenter = Math.hypot(p.x, p.z);
        double tx = 0, tz = 0;
        boolean wantsDash = false, wantsJump = false;

        if (distFromCenter > safeR - 1.1
                || (outerRing.equals("shaking") && distFromCenter > MIDDLE_R - 1.0)
                || (middleRing.equals("shaking") && distFromCenter > INNER_R - 1.0)) {
            tx = 0; tz = 0;
        } else if (mode.equals("crown") && crownActive && !p.id.equals(crownHolderId)) {
            if (crownHolderId == null) {
                tx = crownX; tz = crownZ;
            } else {
                Player h = players.get(crownHolderId);
                if (h != null && h.alive) {
                    tx = h.x; tz = h.z;
                    double d = Math.hypot(h.x - p.x, h.z - p.z);
                    if (d < 4.5 && d > 1.0 && p.dashCd <= 0) wantsDash = true;
                }
            }
        } else if (mode.equals("crown") && p.id.equals(crownHolderId)) {
            Player nearest = null; double minD = 1e9;
            for (Player o : players.values()) {
                if (o.id.equals(p.id) || !o.alive) continue;
                double d = Math.hypot(o.x - p.x, o.z - p.z);
                if (d < minD) { minD = d; nearest = o; }
            }
            if (nearest != null && minD < 6.0) {
                double ax = p.x - nearest.x, az = p.z - nearest.z;
                double len = Math.hypot(ax, az); if (len == 0) len = 1;
                tx = p.x + (ax / len) * 5.0; tz = p.z + (az / len) * 5.0;
                if (Math.hypot(tx, tz) > safeR - 1.6) {
                    double a = Math.atan2(tz, tx) + Math.PI * 0.45;
                    tx = Math.cos(a) * (safeR - 2.4);
                    tz = Math.sin(a) * (safeR - 2.4);
                }
                if (minD < 2.8 && p.dashCd <= 0) wantsDash = true;
            } else {
                double w = System.currentTimeMillis() * 0.0005 + p.id.hashCode();
                tx = Math.cos(w) * Math.min(4.2, safeR - 2.5);
                tz = Math.sin(w) * Math.min(4.2, safeR - 2.5);
            }
        } else {
            boolean foundPk = false;
            for (Pickup pk : pickups) {
                if (Math.hypot(pk.x - p.x, pk.z - p.z) < 4.5 && Math.hypot(pk.x, pk.z) < safeR - 0.8) {
                    tx = pk.x; tz = pk.z; foundPk = true; break;
                }
            }
            if (!foundPk) {
                Player nearest = null; double minD = 1e9;
                for (Player o : players.values()) {
                    if (o.id.equals(p.id) || !o.alive || o.spectating) continue;
                    double d = Math.hypot(o.x - p.x, o.z - p.z);
                    if (d < minD) { minD = d; nearest = o; }
                }
                if (nearest != null) {
                    tx = nearest.x; tz = nearest.z;
                    if (minD < 4.6 && minD > 0.9 && p.dashCd <= 0 && Math.hypot(nearest.x, nearest.z) < safeR + 0.5) {
                        wantsDash = rng.nextDouble() < 0.72;
                    }
                }
            }
        }

        for (double[] b : BUMPERS) {
            double dx = p.x - b[0], dz = p.z - b[1];
            double d = Math.hypot(dx, dz);
            if (d < b[2] + 1.45) {
                tx += (dx / (d == 0 ? 1 : d)) * 3.0;
                tz += (dz / (d == 0 ? 1 : d)) * 3.0;
            }
        }

        if (sweeperEnabled && p.grounded && distFromCenter > 0.8 && distFromCenter < sweeperLength + 0.6) {
            double pa = Math.atan2(p.z, p.x);
            double diff = wrapAngle(pa - sweeperAngle);
            double diffOpp = wrapAngle(diff + Math.PI);
            if ((diff > 0 && diff < 0.42) || (diffOpp > 0 && diffOpp < 0.42)) {
                if (rng.nextDouble() < 0.82) wantsJump = true;
            }
        }

        double dx = tx - p.x, dz = tz - p.z;
        if (Math.hypot(dx, dz) > 0.25) {
            double ang = Math.atan2(dz, dx) + p.botAngleOffset * 0.25;
            p.ix = Math.cos(ang);
            p.iz = Math.sin(ang);
        } else {
            p.ix = 0; p.iz = 0;
        }
        if (wantsJump) p.jumpQueued = true;
        if (wantsDash) p.dashQueued = true;
    }

    private double wrapAngle(double a) {
        while (a > Math.PI) a -= Math.PI * 2.0;
        while (a < -Math.PI) a += Math.PI * 2.0;
        return a;
    }

    // ─── Fixed Timestep Simulation ──────────────────────────────────────────
    private void tickSafe() {
        try {
            long now = System.nanoTime();
            double dt = Math.min(0.05, (now - lastTickNanos) / 1_000_000_000.0);
            lastTickNanos = now;
            synchronized (stateLock) {
                stepPhysics(dt);
            }
        } catch (Exception ignored) {}
    }

    private void broadcastSafe() {
        try {
            if (sessions.isEmpty()) return;
            String payload;
            synchronized (stateLock) {
                payload = serializeState().toString();
            }
            for (WsSession s : sessions.values()) s.sendRawText(payload);
        } catch (Exception ignored) {}
    }

    private void stepPhysics(double dt) {
        if (sweeperEnabled && (phase.equals("playing") || phase.equals("lobby"))) {
            if (phase.equals("playing") && mode.equals("elimination")) {
                sweeperSpeed = Math.min(1.85, 0.68 + roundTime * 0.022);
            } else if (phase.equals("playing")) {
                sweeperSpeed = 0.62;
            } else {
                sweeperSpeed = 0.45;
            }
            sweeperAngle += sweeperSpeed * dt;
            if (sweeperAngle > Math.PI * 2.0) sweeperAngle -= Math.PI * 2.0;
            sweeperLength = Math.min(sweeperLength, getActiveRadius() - 0.35);
            if (outerRing.equals("solid")) sweeperLength = MIDDLE_R - 0.2;
        }

        if (phase.equals("countdown")) {
            countdownTimer -= dt;
            if (countdownTimer <= 0) {
                phase = "playing";
                emitFx("go", new JSONObject());
            }
            return;
        }

        if (phase.equals("roundEnd")) {
            roundEndTimer -= dt;
            if (roundEndTimer <= 0) {
                round += 1;
                startRound(false);
            }
            return;
        }

        boolean isPlaying = phase.equals("playing");
        if (isPlaying) {
            roundTime += dt;
            if (mode.equals("elimination")) {
                if (roundTime >= 22 && !outerRing.equals("fallen")) {
                    outerRing = "fallen";
                    try { emitFx("ringFall", new JSONObject().put("ring", "outer")); } catch (Exception ignored) {}
                } else if (roundTime >= 17 && outerRing.equals("solid")) {
                    outerRing = "shaking";
                    try { emitFx("ringWarn", new JSONObject().put("ring", "outer")); } catch (Exception ignored) {}
                }
                if (roundTime >= 40 && !middleRing.equals("fallen")) {
                    middleRing = "fallen";
                    try { emitFx("ringFall", new JSONObject().put("ring", "middle")); } catch (Exception ignored) {}
                } else if (roundTime >= 35 && middleRing.equals("solid")) {
                    middleRing = "shaking";
                    try { emitFx("ringWarn", new JSONObject().put("ring", "middle")); } catch (Exception ignored) {}
                }
            }
            pickupTimer -= dt;
            if (pickupTimer <= 0) {
                spawnPickup();
                pickupTimer = 8.5 + rng.nextDouble() * 2.5;
            }
            if (crownStealLock > 0) crownStealLock -= dt;
        }

        for (Pickup pk : pickups) pk.age += dt;
        double activeR = getActiveRadius();

        for (Player p : players.values()) {
            if (p.spectating) continue;
            if (!p.alive) {
                if (isPlaying && mode.equals("crown")) {
                    p.respawnTimer -= dt;
                    if (p.respawnTimer <= 0) {
                        double[] spot = pickSpawnSpot(rng.nextInt(6), 6);
                        p.x = spot[0]; p.y = 4.5; p.z = spot[1];
                        p.vx = 0; p.vy = -1; p.vz = 0;
                        p.alive = true; p.grounded = false; p.shieldTimer = 1.5;
                    }
                }
                continue;
            }

            if (p.dashCd > 0) p.dashCd = Math.max(0, p.dashCd - dt);
            if (p.dashTimer > 0) p.dashTimer = Math.max(0, p.dashTimer - dt);
            if (p.megaTimer > 0) p.megaTimer = Math.max(0, p.megaTimer - dt);
            if (p.shieldTimer > 0) p.shieldTimer = Math.max(0, p.shieldTimer - dt);
            if (p.turboTimer > 0) p.turboTimer = Math.max(0, p.turboTimer - dt);
            if (p.stunTimer > 0) p.stunTimer = Math.max(0, p.stunTimer - dt);
            if (p.hitFlash > 0) p.hitFlash = Math.max(0, p.hitFlash - dt);
            if (p.lastHitTimer > 0) {
                p.lastHitTimer -= dt;
                if (p.lastHitTimer <= 0) p.lastHitBy = null;
            }

            if (p.isBot && isPlaying) updateBotAI(p, dt);
            else if (p.isBot) {
                double a = sweeperAngle * 0.6 + p.id.hashCode();
                p.ix = Math.cos(a) * 0.25;
                p.iz = Math.sin(a) * 0.25;
            }

            double ix = p.ix, iz = p.iz;
            double ilen = Math.hypot(ix, iz);
            if (ilen > 1.0) { ix /= ilen; iz /= ilen; }

            if (ilen > 0.08 && p.dashTimer <= 0) {
                double targetYaw = Math.atan2(ix, iz);
                p.yaw += wrapAngle(targetYaw - p.yaw) * Math.min(1.0, dt * 14.0);
            }

            double moveBoost = p.turboTimer > 0 ? 1.24 : 1.0;
            double accel = p.grounded ? (p.stunTimer > 0 ? 18.0 : 54.0) : 22.0;
            if (p.dashTimer <= 0) {
                p.vx += ix * accel * moveBoost * dt;
                p.vz += iz * accel * moveBoost * dt;
                double damp = p.grounded ? Math.exp(-6.2 * dt) : Math.exp(-1.15 * dt);
                p.vx *= damp; p.vz *= damp;
                double maxSpd = MOVE_SPEED * moveBoost;
                double curSpd = Math.hypot(p.vx, p.vz);
                if (curSpd > maxSpd && p.stunTimer <= 0 && p.grounded) {
                    double blend = curSpd + (maxSpd - curSpd) * Math.min(1.0, dt * 7.0);
                    p.vx = (p.vx / curSpd) * blend;
                    p.vz = (p.vz / curSpd) * blend;
                }
            }

            if (p.dashQueued) {
                p.dashQueued = false;
                if (p.dashCd <= 0 && isPlaying) {
                    double dx = ix, dz = iz;
                    if (Math.hypot(dx, dz) < 0.15) {
                        dx = Math.sin(p.yaw); dz = Math.cos(p.yaw);
                    } else {
                        double dl = Math.hypot(dx, dz); dx /= dl; dz /= dl;
                    }
                    p.yaw = Math.atan2(dx, dz);
                    double dashSpd = DASH_SPEED * (p.turboTimer > 0 ? 1.2 : 1.0);
                    p.vx = dx * dashSpd; p.vz = dz * dashSpd;
                    p.dashTimer = DASH_DURATION;
                    p.dashCd = p.turboTimer > 0 ? TURBO_DASH_COOLDOWN : DASH_COOLDOWN;
                    try {
                        emitFx("dash", new JSONObject().put("id", p.id).put("x", p.x).put("y", p.y + 0.5).put("z", p.z).put("color", p.color));
                    } catch (Exception ignored) {}
                }
            }

            if (p.grounded) p.coyoteTimer = 0.12;
            else p.coyoteTimer = Math.max(0, p.coyoteTimer - dt);

            if (p.jumpQueued) {
                p.jumpQueued = false;
                if (p.coyoteTimer > 0) {
                    p.vy = JUMP_VEL; p.grounded = false; p.coyoteTimer = 0;
                    try { emitFx("jump", new JSONObject().put("id", p.id).put("x", p.x).put("y", 0.05).put("z", p.z)); } catch (Exception ignored) {}
                }
            }

            p.vy += GRAVITY * dt;
            p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;

            double pr = playerRadius(p);
            double dist = Math.hypot(p.x, p.z);
            boolean onArena = dist <= activeR + pr * 0.42;

            if (!isPlaying && dist > activeR - pr - 0.3) {
                double cr = activeR - pr - 0.3;
                p.x = (p.x / dist) * cr;
                p.z = (p.z / dist) * cr;
                double nx = -p.x / cr, nz = -p.z / cr;
                double vn = p.vx * nx + p.vz * nz;
                if (vn < 0) { p.vx -= vn * nx * 1.4; p.vz -= vn * nz * 1.4; }
            }

            if (onArena && p.y <= 0 && p.y >= -1.25 && p.vy <= 0) {
                p.y = 0; p.vy = 0; p.grounded = true;
            } else if (p.y > 0.01 || !onArena) {
                p.grounded = false;
            }

            // Bumper collisions
            for (double[] b : BUMPERS) {
                double dx = p.x - b[0], dz = p.z - b[1];
                double d = Math.hypot(dx, dz);
                double minD = b[2] + pr;
                if (d < minD && p.y < 2.2) {
                    double nx = dx / (d == 0 ? 1 : d), nz = dz / (d == 0 ? 1 : d);
                    p.x = b[0] + nx * minD; p.z = b[1] + nz * minD;
                    double spd = Math.max(12.5, Math.hypot(p.vx, p.vz) * 1.38);
                    p.vx = nx * spd; p.vz = nz * spd;
                    p.vy = Math.max(p.vy, 3.2);
                    p.grounded = false; p.dashTimer = 0; p.stunTimer = 0.22; p.hitFlash = 0.2;
                    try {
                        emitFx("bumper", new JSONObject().put("x", b[0] + nx * b[2]).put("y", 0.9).put("z", b[1] + nz * b[2]).put("bx", b[0]).put("bz", b[1]));
                    } catch (Exception ignored) {}
                }
            }

            // Rotating sweeper bar collision
            if (sweeperEnabled && isPlaying && p.y < SWEEPER_HEIGHT + 0.36 && p.y > -0.7) {
                double cosA = Math.cos(sweeperAngle), sinA = Math.sin(sweeperAngle);
                double proj = p.x * cosA + p.z * sinA;
                if (Math.abs(proj) <= sweeperLength) {
                    double perp = -p.x * sinA + p.z * cosA;
                    double hitDist = SWEEPER_HALF_THICK + pr * 0.8;
                    if (Math.abs(perp) < hitDist) {
                        double side = proj >= 0 ? 1 : -1;
                        double pushX = -sinA * side, pushZ = cosA * side;
                        double knock = p.shieldTimer > 0 ? 6.5 : 13.5;
                        double dNorm = dist == 0 ? 1 : dist;
                        p.vx = pushX * knock + (p.x / dNorm) * 4.5;
                        p.vz = pushZ * knock + (p.z / dNorm) * 4.5;
                        p.vy = Math.max(p.vy, 4.6);
                        p.grounded = false; p.dashTimer = 0; p.stunTimer = 0.28; p.hitFlash = 0.25;
                        double sep = hitDist - Math.abs(perp) + 0.2;
                        double sgn = perp == 0 ? side : Math.signum(perp);
                        p.x += -sinA * sgn * sep;
                        p.z += cosA * sgn * sep;
                        try {
                            emitFx("hit", new JSONObject().put("x", p.x).put("y", p.y + 0.7).put("z", p.z).put("power", 0.9));
                        } catch (Exception ignored) {}
                    }
                }
            }

            // Pickups & crown & KO
            if (isPlaying) {
                for (int i = pickups.size() - 1; i >= 0; i--) {
                    Pickup pk = pickups.get(i);
                    if (Math.hypot(p.x - pk.x, p.z - pk.z) < pr + 0.85 && p.y < 1.8) {
                        if (pk.type.equals("mega")) p.megaTimer = 7.0;
                        if (pk.type.equals("shield")) p.shieldTimer = 7.0;
                        if (pk.type.equals("turbo")) p.turboTimer = 6.0;
                        try {
                            emitFx("pickup", new JSONObject().put("id", p.id).put("kind", pk.type).put("x", pk.x).put("z", pk.z));
                        } catch (Exception ignored) {}
                        pickups.remove(i);
                    }
                }

                if (mode.equals("crown") && crownActive && crownHolderId == null && crownStealLock <= 0) {
                    if (Math.hypot(p.x - crownX, p.z - crownZ) < pr + 0.9 && p.y < 2.2) {
                        crownHolderId = p.id;
                        crownStealLock = 0.85;
                        try {
                            emitFx("crownGrab", new JSONObject().put("id", p.id).put("name", p.name).put("x", p.x).put("z", p.z));
                        } catch (Exception ignored) {}
                    }
                }

                if (p.y < KILL_Y) {
                    p.alive = false;
                    p.respawnTimer = 2.1;
                    try {
                        emitFx("ko", new JSONObject().put("id", p.id).put("name", p.name).put("x", p.x).put("z", p.z));
                    } catch (Exception ignored) {}
                    if (p.lastHitBy != null && !p.lastHitBy.equals(p.id)) {
                        Player atk = players.get(p.lastHitBy);
                        if (atk != null) { atk.kos += 1; atk.score += 1; }
                    }
                    if (p.id.equals(crownHolderId)) dropCrown();
                }
            }
        }

        // Player-to-player collisions
        List<Player> active = new ArrayList<>();
        for (Player p : players.values()) if (p.alive && !p.spectating) active.add(p);
        for (int i = 0; i < active.size(); i++) {
            for (int j = i + 1; j < active.size(); j++) {
                Player a = active.get(i), b = active.get(j);
                if (Math.abs(a.y - b.y) > 1.45) continue;
                double dx = b.x - a.x, dz = b.z - a.z;
                double d = Math.hypot(dx, dz);
                double ra = playerRadius(a), rb = playerRadius(b);
                double minD = ra + rb;
                if (d < minD) {
                    double nx = d > 0.0001 ? dx / d : 1.0;
                    double nz = d > 0.0001 ? dz / d : 0.0;
                    double overlap = minD - d;
                    double ma = playerMass(a), mb = playerMass(b);
                    double inv = 1.0 / (ma + mb);
                    a.x -= nx * overlap * (mb * inv);
                    a.z -= nz * overlap * (mb * inv);
                    b.x += nx * overlap * (ma * inv);
                    b.z += nz * overlap * (ma * inv);

                    double aAtk = (a.dashTimer > 0 ? 1.0 : 0) + (a.megaTimer > 0 ? 0.55 : 0);
                    double bAtk = (b.dashTimer > 0 ? 1.0 : 0) + (b.megaTimer > 0 ? 0.55 : 0);
                    double sepVel = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz;
                    double pushB = Math.max(7.2, -sepVel * 1.15) * (1.0 + aAtk * 0.92);
                    double pushA = Math.max(7.2, -sepVel * 1.15) * (1.0 + bAtk * 0.92);
                    if (b.shieldTimer > 0) { pushB *= 0.4; pushA *= 1.45; }
                    if (a.shieldTimer > 0) { pushA *= 0.4; pushB *= 1.45; }
                    pushB /= Math.sqrt(mb);
                    pushA /= Math.sqrt(ma);

                    if (isPlaying) {
                        b.vx = nx * pushB + a.vx * 0.28; b.vz = nz * pushB + a.vz * 0.28;
                        a.vx = -nx * pushA + b.vx * 0.28; a.vz = -nz * pushA + b.vz * 0.28;
                        if (aAtk > 0 || bAtk > 0) {
                            boolean big = Math.max(aAtk, bAtk) > 0.5;
                            if (aAtk >= bAtk) {
                                b.vy = Math.max(b.vy, big ? 4.4 : 2.6);
                                b.stunTimer = 0.26; b.hitFlash = 0.25; b.lastHitBy = a.id; b.lastHitTimer = 4.5;
                            }
                            if (bAtk >= aAtk) {
                                a.vy = Math.max(a.vy, big ? 4.4 : 2.6);
                                a.stunTimer = 0.26; a.hitFlash = 0.25; a.lastHitBy = b.id; a.lastHitTimer = 4.5;
                            }
                            a.dashTimer = 0; b.dashTimer = 0;
                        } else {
                            b.lastHitBy = a.id; b.lastHitTimer = 3.5;
                            a.lastHitBy = b.id; a.lastHitTimer = 3.5;
                        }
                        if (mode.equals("crown") && crownStealLock <= 0) {
                            if (a.id.equals(crownHolderId)) {
                                crownHolderId = b.id; crownStealLock = 1.15;
                                try { emitFx("crownGrab", new JSONObject().put("id", b.id).put("name", b.name).put("x", b.x).put("z", b.z)); } catch (Exception ignored) {}
                            } else if (b.id.equals(crownHolderId)) {
                                crownHolderId = a.id; crownStealLock = 1.15;
                                try { emitFx("crownGrab", new JSONObject().put("id", a.id).put("name", a.name).put("x", a.x).put("z", a.z)); } catch (Exception ignored) {}
                            }
                        }
                        double pwr = Math.min(1.8, Math.max(pushA, pushB) / 12.0);
                        try {
                            emitFx("hit", new JSONObject().put("x", (a.x + b.x) * 0.5).put("y", (a.y + b.y) * 0.5 + 0.75).put("z", (a.z + b.z) * 0.5).put("power", pwr));
                        } catch (Exception ignored) {}
                    } else {
                        a.vx -= nx * 3.5; a.vz -= nz * 3.5;
                        b.vx += nx * 3.5; b.vz += nz * 3.5;
                    }
                }
            }
        }

        // Crown follow & win
        if (isPlaying && mode.equals("crown") && crownActive && crownHolderId != null) {
            Player h = players.get(crownHolderId);
            if (h != null && h.alive) {
                crownX = h.x; crownY = h.y + (h.megaTimer > 0 ? 2.6 : 2.15); crownZ = h.z;
                h.crownTime += dt;
                if (h.crownTime >= CROWN_GOAL) finishRound(h, "crown");
            } else {
                dropCrown();
            }
        }

        // Elimination win
        if (isPlaying && mode.equals("elimination")) {
            int participants = 0, aliveCount = 0;
            Player lastAlive = null;
            for (Player p : players.values()) {
                if (!p.spectating) {
                    participants++;
                    if (p.alive) { aliveCount++; lastAlive = p; }
                }
            }
            if (participants >= 2 && aliveCount <= 1) finishRound(lastAlive, "last");
            else if (participants == 1 && aliveCount == 0) finishRound(null, "draw");
        }
    }

    private void finishRound(Player winner, String reason) {
        if (winner != null) {
            winner.wins += 1;
            winner.score += mode.equals("crown") ? 5 : 3;
            lastWinnerId = winner.id;
            lastWinnerName = winner.name;
            lastWinnerReason = reason;
        } else {
            lastWinnerId = null;
            lastWinnerName = "تعادل!";
            lastWinnerReason = "draw";
        }
        Player top = null;
        for (Player p : players.values()) if (top == null || p.score > top.score) top = p;
        if (mode.equals("crown") || (top != null && top.score >= TARGET_SCORE)) {
            phase = "matchEnd";
            if (top != null) { lastWinnerId = top.id; lastWinnerName = top.name; }
            try { emitFx("matchEnd", new JSONObject().put("winnerName", lastWinnerName)); } catch (Exception ignored) {}
        } else {
            phase = "roundEnd";
            roundEndTimer = 3.2;
            try { emitFx("roundEnd", new JSONObject().put("winnerName", lastWinnerName)); } catch (Exception ignored) {}
        }
    }

    private double r2(double v) {
        return Math.round(v * 100.0) / 100.0;
    }

    private JSONObject serializeState() throws Exception {
        JSONArray pArr = new JSONArray();
        for (Player p : players.values()) {
            JSONObject o = new JSONObject();
            o.put("id", p.id);
            o.put("name", p.name);
            o.put("color", p.color);
            o.put("hat", p.hat);
            o.put("isBot", p.isBot);
            o.put("score", p.score);
            o.put("kos", p.kos);
            o.put("wins", p.wins);
            o.put("crownTime", Math.round(p.crownTime * 10.0) / 10.0);
            o.put("x", r2(p.x));
            o.put("y", r2(p.y));
            o.put("z", r2(p.z));
            o.put("vx", r2(p.vx));
            o.put("vz", r2(p.vz));
            o.put("yaw", r2(p.yaw));
            o.put("alive", p.alive);
            o.put("spectating", p.spectating);
            o.put("grounded", p.grounded);
            o.put("dashing", p.dashTimer > 0);
            double cdBase = p.turboTimer > 0 ? TURBO_DASH_COOLDOWN : DASH_COOLDOWN;
            o.put("dashCdRatio", r2(Math.min(1.0, p.dashCd / cdBase)));
            o.put("mega", p.megaTimer > 0);
            o.put("shield", p.shieldTimer > 0);
            o.put("turbo", p.turboTimer > 0);
            o.put("hitFlash", p.hitFlash > 0);
            pArr.put(o);
        }

        JSONArray pkArr = new JSONArray();
        for (Pickup pk : pickups) {
            JSONObject o = new JSONObject();
            o.put("id", pk.id);
            o.put("type", pk.type);
            o.put("x", r2(pk.x));
            o.put("z", r2(pk.z));
            o.put("age", r2(pk.age));
            pkArr.put(o);
        }

        JSONArray evArr = new JSONArray();
        for (JSONObject ev : events) evArr.put(ev);
        events.clear();

        JSONObject snap = new JSONObject();
        snap.put("phase", phase);
        snap.put("mode", mode);
        snap.put("sweeperEnabled", sweeperEnabled);
        snap.put("hostId", hostId == null ? JSONObject.NULL : hostId);
        snap.put("round", round);
        snap.put("countdown", Math.max(0.0, Math.round(countdownTimer * 10.0) / 10.0));
        snap.put("roundTime", Math.round(roundTime * 10.0) / 10.0);
        snap.put("lastWinnerId", lastWinnerId == null ? JSONObject.NULL : lastWinnerId);
        snap.put("lastWinnerName", lastWinnerName);
        snap.put("lastWinnerReason", lastWinnerReason);
        snap.put("rings", new JSONObject().put("outer", outerRing).put("middle", middleRing));
        snap.put("sweeper", new JSONObject().put("enabled", sweeperEnabled).put("angle", r2(sweeperAngle)).put("length", r2(sweeperLength)));
        snap.put("crown", new JSONObject().put("active", crownActive).put("holderId", crownHolderId == null ? JSONObject.NULL : crownHolderId).put("x", r2(crownX)).put("y", r2(crownY)).put("z", r2(crownZ)));
        snap.put("pickups", pkArr);
        snap.put("players", pArr);
        snap.put("events", evArr);

        JSONObject env = new JSONObject();
        env.put("e", "state");
        env.put("d", snap);
        return env;
    }
}

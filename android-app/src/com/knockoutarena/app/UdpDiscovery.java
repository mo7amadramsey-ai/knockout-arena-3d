package com.knockoutarena.app;

import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;

/**
 * Lightweight UDP beacon so friends with the APK auto-discover a hosted room over hotspot.
 */
public class UdpDiscovery {
    public static final int DISCOVERY_PORT = 3001;
    private static final String PREFIX = "KNOCKOUT3D:";

    private Thread beaconThread;
    private volatile boolean broadcasting = false;

    public void startBeacon(final int gamePort) {
        if (broadcasting) return;
        broadcasting = true;
        beaconThread = new Thread(() -> {
            try (DatagramSocket sock = new DatagramSocket()) {
                sock.setBroadcast(true);
                while (broadcasting) {
                    List<GameServer.NetAddr> addrs = GameServer.detectLocalUrls(gamePort);
                    String ip = addrs.get(0).ip;
                    byte[] msg = (PREFIX + ip + ":" + gamePort).getBytes(StandardCharsets.UTF_8);
                    try {
                        sock.send(new DatagramPacket(msg, msg.length, InetAddress.getByName("255.255.255.255"), DISCOVERY_PORT));
                    } catch (Exception ignored) {}
                    // Also send directed subnet broadcast for Android hotspots
                    int lastDot = ip.lastIndexOf('.');
                    if (lastDot > 0) {
                        String bcast = ip.substring(0, lastDot + 1) + "255";
                        try {
                            sock.send(new DatagramPacket(msg, msg.length, InetAddress.getByName(bcast), DISCOVERY_PORT));
                        } catch (Exception ignored) {}
                    }
                    Thread.sleep(1200);
                }
            } catch (Exception ignored) {}
        }, "udp-beacon");
        beaconThread.start();
    }

    public void stopBeacon() {
        broadcasting = false;
        if (beaconThread != null) beaconThread.interrupt();
    }

    public interface OnFoundListener {
        void onFound(String hostIp, int port);
    }

    public static Thread listenOnce(final int timeoutMs, final OnFoundListener listener) {
        Thread t = new Thread(() -> {
            try (DatagramSocket sock = new DatagramSocket(DISCOVERY_PORT)) {
                sock.setBroadcast(true);
                sock.setSoTimeout(timeoutMs);
                byte[] buf = new byte[128];
                DatagramPacket pkt = new DatagramPacket(buf, buf.length);
                sock.receive(pkt);
                String text = new String(pkt.getData(), 0, pkt.getLength(), StandardCharsets.UTF_8).trim();
                if (text.startsWith(PREFIX)) {
                    String hostPart = text.substring(PREFIX.length());
                    String[] parts = hostPart.split(":");
                    if (parts.length == 2) {
                        String ip = pkt.getAddress().getHostAddress();
                        int p = Integer.parseInt(parts[1]);
                        listener.onFound(ip, p);
                    }
                }
            } catch (Exception ignored) {}
        }, "udp-listen");
        t.start();
        return t;
    }
}

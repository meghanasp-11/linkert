package com.linkret.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.linkret.model.UserProfile;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.Signature;
import java.security.interfaces.ECPrivateKey;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.ECParameterSpec;
import java.security.spec.ECPoint;
import java.security.spec.ECPrivateKeySpec;
import java.security.spec.ECPublicKeySpec;
import java.time.Duration;
import java.util.Base64;
import java.util.Map;

@Service
@RequiredArgsConstructor
@Slf4j
public class PushNotificationService {

    private static final Duration PUSH_TIMEOUT = Duration.ofSeconds(10);

    private final ObjectMapper objectMapper;

    @Value("${linkret.vapid.public-key:}")
    private String vapidPublicKey;

    @Value("${linkret.vapid.private-key:}")
    private String vapidPrivateKey;

    private final HttpClient httpClient = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(5))
            .build();

    /**
     * Sends a Web Push notification when VAPID keys + subscription are configured.
     * Falls back to clean console logging for local/dev/free-tier usage without secrets.
     */
    public void sendNotification(UserProfile profile, String title, String body, Map<String, Object> data) {
        String payload = buildPayload(title, body, data);
        String subscriptionJson = profile != null ? profile.getPushSubscriptionJson() : null;

        if (isBlank(vapidPublicKey) || isBlank(vapidPrivateKey) || isBlank(subscriptionJson)) {
            log.info("[PUSH-LOG] Web Push not fully configured; logging payload instead. userId={} title={} body={} payload={}",
                    profile != null ? profile.getId() : null,
                    title,
                    body,
                    payload);
            return;
        }

        try {
            sendWebPush(subscriptionJson, payload);
            log.info("[PUSH-SENT] userId={} title={}", profile.getId(), title);
        } catch (Exception ex) {
            // Never fail scheduler because of push delivery issues.
            log.warn("[PUSH-FAIL] userId={} reason={}. payload={}",
                    profile != null ? profile.getId() : null,
                    ex.toString(),
                    payload);
        }
    }

    private String buildPayload(String title, String body, Map<String, Object> data) {
        try {
            ObjectNode root = objectMapper.createObjectNode();
            root.put("title", title == null ? "LinkRet" : title);
            root.put("body", body == null ? "" : body);
            if (data != null && !data.isEmpty()) {
                root.set("data", objectMapper.valueToTree(data));
            }
            return objectMapper.writeValueAsString(root);
        } catch (Exception e) {
            return "{\"title\":\"" + safe(title) + "\",\"body\":\"" + safe(body) + "\"}";
        }
    }

    private void sendWebPush(String subscriptionJson, String payload) throws Exception {
        var sub = objectMapper.readTree(subscriptionJson);
        String endpoint = text(sub, "endpoint");
        String p256dh = text(sub.path("keys"), "p256dh");
        String auth = text(sub.path("keys"), "auth");
        if (isBlank(endpoint) || isBlank(p256dh) || isBlank(auth)) {
            throw new IllegalArgumentException("Invalid push subscription JSON (missing endpoint/keys)");
        }

        byte[] payloadBytes = payload.getBytes(StandardCharsets.UTF_8);
        byte[] clientPublic = base64UrlDecode(p256dh);
        byte[] clientAuth = base64UrlDecode(auth);

        EncryptedPayload encrypted = encryptPayload(clientPublic, clientAuth, payloadBytes);
        String jwt = buildVapidJwt(endpoint, vapidPublicKey, vapidPrivateKey);

        HttpRequest request = HttpRequest.newBuilder()
                .uri(URI.create(endpoint))
                .timeout(PUSH_TIMEOUT)
                .header("TTL", "60")
                .header("Content-Encoding", "aes128gcm")
                .header("Content-Type", "application/octet-stream")
                .header("Authorization", "vapid t=" + jwt + ", k=" + vapidPublicKey.trim())
                .POST(HttpRequest.BodyPublishers.ofByteArray(encrypted.body()))
                .build();

        HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
        if (response.statusCode() / 100 != 2) {
            throw new IllegalStateException("Push endpoint returned HTTP " + response.statusCode() + ": " + abbreviate(response.body(), 200));
        }
    }

    /**
     * Minimal RFC8291/RFC8188 (aes128gcm) payload encryption for Web Push.
     * This keeps the app dependency-light (no web-push/BouncyCastle required to compile).
     */
    private EncryptedPayload encryptPayload(byte[] uaPublicRaw, byte[] authSecret, byte[] payload) throws Exception {
        if (uaPublicRaw == null || uaPublicRaw.length != 65 || uaPublicRaw[0] != 0x04) {
            throw new IllegalArgumentException("Invalid subscription p256dh public key");
        }
        if (authSecret == null || authSecret.length != 16) {
            throw new IllegalArgumentException("Invalid subscription auth secret");
        }

        KeyPairGenerator kpg = KeyPairGenerator.getInstance("EC");
        kpg.initialize(new ECGenParameterSpec("secp256r1"));
        KeyPair asKeyPair = kpg.generateKeyPair();
        ECPublicKey asPublic = (ECPublicKey) asKeyPair.getPublic();
        ECPrivateKey asPrivate = (ECPrivateKey) asKeyPair.getPrivate();

        ECPublicKey uaPublic = decodeEcPublicKey(uaPublicRaw, asPublic.getParams());
        byte[] sharedSecret = ecdh(asPrivate, uaPublic);

        byte[] salt = randomBytes(16);
        byte[] ikm = hkdfExpand(hkdfExtract(authSecret, sharedSecret), "WebPush: info\0".getBytes(StandardCharsets.UTF_8), 32, uaPublicRaw, asPublic);
        byte[] prk = hkdfExtract(salt, ikm);
        byte[] cek = hkdfExpand(prk, "Content-Encoding: aes128gcm\0".getBytes(StandardCharsets.UTF_8), 16);
        byte[] nonce = hkdfExpand(prk, "Content-Encoding: nonce\0".getBytes(StandardCharsets.UTF_8), 12);

        // aes128gcm record: ciphertext + 16-byte GCM tag, with a single record delimiter byte 0x02.
        byte[] plaintext = new byte[payload.length + 1];
        System.arraycopy(payload, 0, plaintext, 0, payload.length);
        plaintext[plaintext.length - 1] = 2;

        javax.crypto.Cipher cipher = javax.crypto.Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(javax.crypto.Cipher.ENCRYPT_MODE,
                new javax.crypto.spec.SecretKeySpec(cek, "AES"),
                new javax.crypto.spec.GCMParameterSpec(128, nonce));
        byte[] ciphertext = cipher.doFinal(plaintext);

        byte[] senderPublicRaw = encodeEcPublicKey(asPublic);
        byte[] header = new byte[16 + 4 + 1 + senderPublicRaw.length];
        int pos = 0;
        System.arraycopy(salt, 0, header, pos, 16); pos += 16;
        // rs (record size) = 4096
        header[pos++] = 0; header[pos++] = 0; header[pos++] = 0x10; header[pos++] = 0x00;
        header[pos++] = 65; // sender public key length
        System.arraycopy(senderPublicRaw, 0, header, pos, senderPublicRaw.length);

        byte[] body = new byte[header.length + ciphertext.length];
        System.arraycopy(header, 0, body, 0, header.length);
        System.arraycopy(ciphertext, 0, body, header.length, ciphertext.length);
        return new EncryptedPayload(body);
    }

    private String buildVapidJwt(String endpoint, String publicKeyB64, String privateKeyB64) throws Exception {
        URI uri = URI.create(endpoint);
        String audience = uri.getScheme() + "://" + uri.getHost()
                + (uri.getPort() > 0 ? ":" + uri.getPort() : "");
        long exp = (System.currentTimeMillis() / 1000L) + 12 * 60 * 60;

        String headerJson = "{\"typ\":\"JWT\",\"alg\":\"ES256\"}";
        String payloadJson = "{\"aud\":\"" + audience + "\",\"exp\":" + exp + ",\"sub\":\"mailto:admin@linkret.local\"}";
        String header = base64UrlEncode(headerJson.getBytes(StandardCharsets.UTF_8));
        String payload = base64UrlEncode(payloadJson.getBytes(StandardCharsets.UTF_8));
        String signingInput = header + "." + payload;

        ECPrivateKey privateKey = decodeEcPrivateKey(base64UrlDecode(privateKeyB64));
        Signature sig = Signature.getInstance("SHA256withECDSA");
        sig.initSign(privateKey);
        sig.update(signingInput.getBytes(StandardCharsets.UTF_8));
        byte[] der = sig.sign();
        byte[] jose = derToJose(der, 64);
        return signingInput + "." + base64UrlEncode(jose);
    }

    private static byte[] hkdfExtract(byte[] salt, byte[] ikm) throws Exception {
        javax.crypto.Mac mac = javax.crypto.Mac.getInstance("HmacSHA256");
        mac.init(new javax.crypto.spec.SecretKeySpec(salt, "HmacSHA256"));
        return mac.doFinal(ikm);
    }

    private static byte[] hkdfExpand(byte[] prk, byte[] info, int len) throws Exception {
        javax.crypto.Mac mac = javax.crypto.Mac.getInstance("HmacSHA256");
        mac.init(new javax.crypto.spec.SecretKeySpec(prk, "HmacSHA256"));
        mac.update(info);
        mac.update((byte) 1);
        byte[] out = mac.doFinal();
        byte[] result = new byte[len];
        System.arraycopy(out, 0, result, 0, len);
        return result;
    }

    // Overload used for WebPush "info" that includes both public keys.
    private static byte[] hkdfExpand(byte[] prk, byte[] infoPrefix, int len, byte[] uaPublicRaw, ECPublicKey asPublic) throws Exception {
        byte[] asRaw = encodeEcPublicKey(asPublic);
        // "WebPush: info\0" + recipient_public_key + sender_public_key
        byte[] context = new byte[infoPrefix.length + uaPublicRaw.length + asRaw.length];
        int p = 0;
        System.arraycopy(infoPrefix, 0, context, p, infoPrefix.length); p += infoPrefix.length;
        System.arraycopy(uaPublicRaw, 0, context, p, uaPublicRaw.length); p += uaPublicRaw.length;
        System.arraycopy(asRaw, 0, context, p, asRaw.length);
        return hkdfExpand(prk, context, len);
    }

    private static byte[] ecdh(ECPrivateKey privateKey, ECPublicKey publicKey) throws Exception {
        javax.crypto.KeyAgreement ka = javax.crypto.KeyAgreement.getInstance("ECDH");
        ka.init(privateKey);
        ka.doPhase(publicKey, true);
        return ka.generateSecret();
    }

    private static ECPublicKey decodeEcPublicKey(byte[] raw, ECParameterSpec params) throws Exception {
        if (raw.length != 65 || raw[0] != 0x04) throw new IllegalArgumentException("Only uncompressed P-256 keys supported");
        byte[] x = new byte[32];
        byte[] y = new byte[32];
        System.arraycopy(raw, 1, x, 0, 32);
        System.arraycopy(raw, 33, y, 0, 32);
        ECPoint point = new ECPoint(new java.math.BigInteger(1, x), new java.math.BigInteger(1, y));
        return (ECPublicKey) KeyFactory.getInstance("EC").generatePublic(new ECPublicKeySpec(point, params));
    }

    private static byte[] encodeEcPublicKey(ECPublicKey key) {
        byte[] x = toFixed(key.getW().getAffineX().toByteArray(), 32);
        byte[] y = toFixed(key.getW().getAffineY().toByteArray(), 32);
        byte[] out = new byte[65];
        out[0] = 0x04;
        System.arraycopy(x, 0, out, 1, 32);
        System.arraycopy(y, 0, out, 33, 32);
        return out;
    }

    private static ECPrivateKey decodeEcPrivateKey(byte[] raw) throws Exception {
        // raw is 32-byte scalar; derive params from P-256 curve
        KeyPairGenerator kpg = KeyPairGenerator.getInstance("EC");
        kpg.initialize(new ECGenParameterSpec("secp256r1"));
        ECPublicKey tmp = (ECPublicKey) kpg.generateKeyPair().getPublic();
        ECParameterSpec params = tmp.getParams();
        return (ECPrivateKey) KeyFactory.getInstance("EC")
                .generatePrivate(new ECPrivateKeySpec(new java.math.BigInteger(1, raw), params));
    }

    private static byte[] derToJose(byte[] der, int size) {
        // DER: 30 len 02 rLen r 02 sLen s
        int offset = 3;
        int rLen = der[offset++];
        byte[] r = new byte[rLen];
        System.arraycopy(der, offset, r, 0, rLen);
        offset += rLen + 1;
        int sLen = der[offset++];
        byte[] s = new byte[sLen];
        System.arraycopy(der, offset, s, 0, sLen);
        byte[] out = new byte[size];
        copyFixed(r, out, 0, size / 2);
        copyFixed(s, out, size / 2, size / 2);
        return out;
    }

    private static void copyFixed(byte[] src, byte[] dst, int dstPos, int len) {
        if (src.length == len + 1 && src[0] == 0) {
            System.arraycopy(src, 1, dst, dstPos, len);
        } else if (src.length > len) {
            System.arraycopy(src, src.length - len, dst, dstPos, len);
        } else {
            System.arraycopy(src, 0, dst, dstPos + (len - src.length), src.length);
        }
    }

    private static byte[] toFixed(byte[] src, int len) {
        byte[] out = new byte[len];
        if (src.length == len + 1 && src[0] == 0) {
            System.arraycopy(src, 1, out, 0, len);
        } else if (src.length > len) {
            System.arraycopy(src, src.length - len, out, 0, len);
        } else {
            System.arraycopy(src, 0, out, len - src.length, src.length);
        }
        return out;
    }

    private static byte[] randomBytes(int len) {
        byte[] b = new byte[len];
        new java.security.SecureRandom().nextBytes(b);
        return b;
    }

    private static byte[] base64UrlDecode(String s) {
        return Base64.getUrlDecoder().decode(pad(s));
    }

    private static String base64UrlEncode(byte[] bytes) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    private static String pad(String s) {
        // Java's URL decoder accepts unpadded in newer JDKs, but be safe.
        return s;
    }

    private static String text(com.fasterxml.jackson.databind.JsonNode node, String field) {
        if (node == null) return null;
        com.fasterxml.jackson.databind.JsonNode v = node.get(field);
        if (v == null || v.isNull()) return null;
        String s = v.asText();
        return s == null || s.isBlank() ? null : s;
    }

    private static boolean isBlank(String s) {
        return s == null || s.isBlank();
    }

    private static String safe(String s) {
        if (s == null) return "";
        return s.replace("\\", "\\\\").replace("\"", "\\\"");
    }

    private static String abbreviate(String value, int max) {
        if (value == null) return "";
        String n = value.replaceAll("\\s+", " ").trim();
        return n.length() <= max ? n : n.substring(0, max) + "...";
    }

    private record EncryptedPayload(byte[] body) {}
}

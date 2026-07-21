const express = require('express');
const qrcode = require('qrcode');
const {
    default: makeWASocket,
    useMultiFileAuthState,
    fetchLatestBaileysVersion,
    DisconnectReason,
} = require('@whiskeysockets/baileys');
const Pino = require('pino');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

let sock = null;
let isReady = false;
let qrCodeData = null;
let spamInterval = null;
let spamActive = false;
let spamSpeed = 3000;
let targetChatId = null;
let messageList = [];
let currentMessageIndex = 0;

// ========== WHATSAPP BAİLEYS ==========
async function connectToWhatsApp() {
    try {
        const { state, saveCreds } = await useMultiFileAuthState('session');
        const { version } = await fetchLatestBaileysVersion();

        sock = makeWASocket({
            version,
            logger: Pino({ level: 'silent' }),
            auth: state,
            browser: ['Chrome (Linux)', '', ''],
            syncFullHistory: false,
            markOnlineOnConnect: false,
            defaultQueryTimeoutMs: 60000,
            keepAliveIntervalMs: 30000,
            generateHighQualityLinkPreview: false,
            patchMessageBeforeSending: (message) => {
                const requiresPatch = !!(
                    message.buttonsMessage ||
                    message.templateMessage ||
                    message.listMessage
                );
                if (requiresPatch) {
                    message = {
                        viewOnceMessage: {
                            message: {
                                messageContextInfo: {
                                    deviceListMetadataVersion: 2,
                                    deviceListMetadata: {},
                                },
                                ...message,
                            },
                        },
                    };
                }
                return message;
            },
        });

        sock.ev.on('connection.update', async (update) => {
            const { connection, lastDisconnect, qr } = update;

            if (qr) {
                try {
                    qrCodeData = await qrcode.toDataURL(qr, { width: 280, margin: 2 });
                    isReady = false;
                    console.log('📱 QR KOD OLUŞTU!');
                } catch (err) {
                    console.error('❌ QR resmi üretilemedi:', err.message);
                }
            }

            if (connection === 'close') {
                const statusCode = lastDisconnect?.error?.output?.statusCode;
                const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
                isReady = false;
                console.log('🔌 Bağlantı kapandı. Kod:', statusCode);
                if (shouldReconnect) {
                    console.log('🔄 Yeniden bağlanılıyor...');
                    setTimeout(() => connectToWhatsApp(), 3000);
                } else {
                    console.log('🚪 Oturum kapatıldı. Session silinmeli.');
                }
            }

            if (connection === 'open') {
                isReady = true;
                qrCodeData = null;
                console.log('✅ WhatsApp HAZIR!');
            }
        });

        sock.ev.on('creds.update', saveCreds);
        console.log('📱 WhatsApp bağlantısı başlatıldı...');
    } catch (error) {
        console.error('❌ Bağlantı hatası:', error.message);
        setTimeout(() => connectToWhatsApp(), 5000);
    }
}

// ========== SPAM ==========
function startSpam() {
    if (!isReady || !targetChatId || messageList.length === 0) return false;
    if (spamActive) return false;

    spamActive = true;
    currentMessageIndex = 0;

    spamInterval = setInterval(async () => {
        // Bağlantı kopmuşsa bekle ama durma
        if (!isReady || !sock) return;

        try {
            // Her zaman "Yazıyor..." efekti göster
            await sock.sendPresenceUpdate('composing', targetChatId);

            // Sonsuz döngü: index sınırı aşarsa sıfırla
            if (currentMessageIndex >= messageList.length) {
                currentMessageIndex = 0;
            }

            const msg = messageList[currentMessageIndex];
            await sock.sendMessage(targetChatId, { text: msg });
            console.log(`📤 [${currentMessageIndex + 1}/${messageList.length}] ${msg.substring(0, 40)}`);

            currentMessageIndex++;
        } catch (error) {
            // Hata olsa bile durmuyoruz, sadece logla
            console.error('❌ Gönderim hatası:', error.message);
        }
    }, spamSpeed);

    return true;
}

function stopSpam() {
    if (spamInterval) {
        clearInterval(spamInterval);
        spamInterval = null;
    }
    spamActive = false;
    currentMessageIndex = 0;
    console.log('⏹️ Spam durduruldu');
}

// ========== WEB ==========
app.get('/', (req, res) => {
    const html = `
<!DOCTYPE html>
<html>
<head>
    <title>WhatsApp Spammer</title>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body { font-family: Arial; background: #0a0a0a; color: #fff; padding: 15px; }
        .container { max-width: 700px; margin: 0 auto; background: #1a1a1a; padding: 20px; border-radius: 12px; }
        h1 { text-align: center; color: #25D366; margin-bottom: 20px; }
        .status { display: flex; align-items: center; gap: 12px; background: #222; padding: 12px; border-radius: 8px; margin-bottom: 15px; }
        .dot { width: 12px; height: 12px; border-radius: 50%; display: inline-block; }
        .dot.on { background: #25D366; box-shadow: 0 0 10px #25D366; }
        .dot.off { background: #ff4444; box-shadow: 0 0 10px #ff4444; }
        .qr-box { text-align: center; background: #111; padding: 20px; border-radius: 8px; margin-bottom: 15px; min-height: 150px; display: flex; flex-direction: column; align-items: center; justify-content: center; }
        .qr-box img { max-width: 220px; background: #fff; padding: 10px; border-radius: 10px; }
        .qr-box .placeholder { color: #555; font-size: 14px; }
        .control { background: #222; padding: 15px; border-radius: 8px; margin-bottom: 15px; }
        .control label { display: block; color: #aaa; font-size: 13px; margin-bottom: 4px; }
        .control input, .control textarea { width: 100%; padding: 8px; border: 1px solid #444; border-radius: 6px; background: #111; color: #fff; font-size: 14px; margin-bottom: 10px; }
        .btn { padding: 10px 20px; border: none; border-radius: 6px; font-weight: bold; cursor: pointer; margin: 3px; }
        .btn-start { background: #25D366; color: #000; }
        .btn-stop { background: #ff4444; color: #fff; }
        .btn-chats { background: #0066ff; color: #fff; }
        .btn:disabled { opacity: 0.4; cursor: not-allowed; }
        .msg-box { background: #111; padding: 10px; border-radius: 8px; max-height: 200px; overflow-y: auto; border: 1px solid #333; }
        .msg-item { padding: 5px 10px; border-bottom: 1px solid #222; font-size: 13px; }
        .chat-list { background: #111; padding: 10px; border-radius: 8px; max-height: 150px; overflow-y: auto; margin-bottom: 10px; border: 1px solid #333; }
        .chat-item { padding: 5px 10px; border-bottom: 1px solid #222; cursor: pointer; }
        .chat-item:hover { background: #222; }
        .chat-item .name { color: #25D366; }
        .chat-item .id { color: #666; font-size: 11px; }
        .flex { display: flex; gap: 10px; flex-wrap: wrap; }
        .typing { color: #25D366; font-style: italic; animation: blink 1s infinite; }
        @keyframes blink { 0%,100%{opacity:1} 50%{opacity:0} }
        .footer { text-align: center; margin-top: 20px; color: #555; font-size: 11px; }
        .refresh-btn { background: #444; color: #fff; border: none; padding: 5px 15px; border-radius: 5px; cursor: pointer; margin-top: 10px; }
        .progress { color: #25D366; font-size: 12px; margin-top: 5px; }
    </style>
</head>
<body>
<div class="container">
    <h1>💬 WhatsApp Spammer</h1>

    <div class="status">
        <span class="dot ${isReady ? 'on' : 'off'}" id="statusDot"></span>
        <span><strong>Durum:</strong> <span id="statusText">${isReady ? '✅ Bağlı' : '⏳ Bağlanıyor...'}</span></span>
        <span style="margin-left:auto;font-size:11px;color:#666;" id="statusDetail">${isReady ? 'Oturum kalıcı' : 'QR bekleniyor'}</span>
    </div>

    <div class="qr-box" id="qrBox">
        ${qrCodeData
            ? `<img src="${qrCodeData}" id="qrImage" />`
            : `<div class="placeholder" id="qrPlaceholder">${isReady ? '✅ Zaten bağlısınız' : '⏳ QR kod bekleniyor...'}</div>`}
        <div style="font-size:12px;color:#888;margin-top:8px;">${qrCodeData ? '📱 WhatsApp ile tara' : isReady ? '✅ Oturum aktif' : '⏳ Bekleyin...'}</div>
        <button class="refresh-btn" onclick="refreshQR()">🔄 QR Yenile</button>
    </div>

    <div class="control">
        <label>⏱️ Hız (ms) — minimum 500</label>
        <input type="number" id="speed" value="${spamSpeed}" min="500" step="500" />

        <label>📌 Hedef ID</label>
        <input type="text" id="target" placeholder="örn: 905551234567@c.us" value="${targetChatId || ''}" />

        <label>📝 Mesajlar (her satır 1 mesaj — sonsuz döngü yapar)</label>
        <textarea id="messages" rows="4">${messageList.length > 0 ? messageList.join('\n') : 'Merhaba!\nNasılsın?\nTest mesajı'}</textarea>

        <div class="flex">
            <button class="btn btn-start" onclick="startSpam()" id="btnStart" ${!isReady ? 'disabled' : ''}>▶ Başlat</button>
            <button class="btn btn-stop" onclick="stopSpam()" id="btnStop" ${!spamActive ? 'disabled' : ''}>⏹ Durdur</button>
            <button class="btn btn-chats" onclick="getChats()">🔄 Sohbetler</button>
        </div>
        <div class="progress" id="progressText" style="${spamActive ? '' : 'display:none;'}">⏳ Gönderiliyor...</div>
    </div>

    <div class="chat-list" id="chatList">
        <div style="color:#666;text-align:center;padding:10px;">"Sohbetler" butonuna tıklayın</div>
    </div>

    <div class="control">
        <div style="display:flex;justify-content:space-between;margin-bottom:8px;">
            <span>📜 Mesaj Geçmişi</span>
            <span class="typing" id="typingIndicator" style="${spamActive ? '' : 'display:none;'}">✍️ typing...</span>
        </div>
        <div class="msg-box" id="msgBox">
            <div style="color:#666;text-align:center;padding:15px;">Mesajlar burada görünecek</div>
        </div>
    </div>

    <div class="footer">⚠️ Eğitim amaçlıdır | Sonsuz döngü aktif | Oturum kalıcı</div>
</div>

<script>
    let logCount = 0;

    function addLog(msg) {
        const box = document.getElementById('msgBox');
        if (logCount === 0) box.innerHTML = '';
        const div = document.createElement('div');
        div.className = 'msg-item';
        div.innerHTML = \`#\${++logCount} \${msg}\`;
        box.appendChild(div);
        box.scrollTop = box.scrollHeight;
        if (logCount > 200) { box.removeChild(box.firstChild); logCount--; }
    }

    async function startSpam() {
        const speed = parseInt(document.getElementById('speed').value) || 3000;
        const target = document.getElementById('target').value.trim();
        const messages = document.getElementById('messages').value.split('\\n').filter(m => m.trim());
        if (!target) { alert('Hedef girin!'); return; }
        if (!messages.length) { alert('En az 1 mesaj girin!'); return; }

        const res = await fetch('/api/start', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ speed, target, messages })
        });
        const data = await res.json();
        if (data.success) {
            addLog('🚀 Spam başlatıldı! Sonsuz döngü aktif.');
            document.getElementById('btnStart').disabled = true;
            document.getElementById('btnStop').disabled = false;
            document.getElementById('typingIndicator').style.display = 'inline';
            document.getElementById('progressText').style.display = 'block';
        } else {
            alert('Hata: ' + data.error);
        }
    }

    async function stopSpam() {
        const res = await fetch('/api/stop', { method: 'POST' });
        const data = await res.json();
        if (data.success) {
            addLog('⏹️ Spam durduruldu');
            document.getElementById('btnStart').disabled = false;
            document.getElementById('btnStop').disabled = true;
            document.getElementById('typingIndicator').style.display = 'none';
            document.getElementById('progressText').style.display = 'none';
        }
    }

    async function getChats() {
        const res = await fetch('/api/chats');
        const data = await res.json();
        if (data.success && data.chats) {
            const list = document.getElementById('chatList');
            list.innerHTML = data.chats.length === 0
                ? '<div style="color:#666;text-align:center;padding:10px;">Grup bulunamadı</div>'
                : data.chats.map(c => \`
                    <div class="chat-item" onclick="selectChat('\${c.id}')">
                        <span class="name">\${c.name}</span>
                        <span class="id">\${c.id}</span>
                    </div>
                \`).join('');
        } else {
            alert('Hata: ' + (data.error || 'Bilinmeyen'));
        }
    }

    function selectChat(id) {
        document.getElementById('target').value = id;
        addLog('📌 Hedef seçildi: ' + id);
    }

    function refreshQR() {
        fetch('/api/refreshqr', { method: 'POST' });
        addLog('🔄 QR yenileme istendi...');
    }

    // Her 3 saniyede status + log güncelle
    setInterval(async () => {
        try {
            const res = await fetch('/api/status');
            const data = await res.json();

            const dot = document.getElementById('statusDot');
            const text = document.getElementById('statusText');
            const detail = document.getElementById('statusDetail');

            if (data.isReady) {
                dot.className = 'dot on';
                text.innerHTML = '✅ Bağlı';
                detail.innerHTML = 'Oturum kalıcı';
                if (!data.spamActive) {
                    document.getElementById('btnStart').disabled = false;
                }
            } else {
                dot.className = 'dot off';
                text.innerHTML = '⏳ Bağlanıyor...';
                detail.innerHTML = 'QR bekleniyor';
                document.getElementById('btnStart').disabled = true;
            }

            // QR güncelle
            if (data.qr) {
                const qrBox = document.getElementById('qrBox');
                if (!qrBox.dataset.currentQr || qrBox.dataset.currentQr !== data.qr) {
                    qrBox.dataset.currentQr = data.qr;
                    qrBox.innerHTML = \`
                        <img src="\${data.qr}" />
                        <div style="font-size:12px;color:#888;margin-top:8px;">📱 WhatsApp ile tara</div>
                        <button class="refresh-btn" onclick="refreshQR()">🔄 QR Yenile</button>
                    \`;
                    addLog('📱 Yeni QR kod geldi!');
                }
            } else if (data.isReady) {
                const qrBox = document.getElementById('qrBox');
                if (qrBox.dataset.currentQr) {
                    delete qrBox.dataset.currentQr;
                    qrBox.innerHTML = \`
                        <div class="placeholder">✅ Zaten bağlısınız</div>
                        <button class="refresh-btn" onclick="refreshQR()">🔄 QR Yenile</button>
                    \`;
                }
            }

            // Spam durumu
            if (data.spamActive) {
                document.getElementById('typingIndicator').style.display = 'inline';
                document.getElementById('progressText').style.display = 'block';
                document.getElementById('progressText').innerHTML =
                    \`✍️ Gönderiliyor... [\${data.currentIndex + 1}/\${data.messageCount}] — sonsuz döngü\`;
                document.getElementById('btnStop').disabled = false;
                document.getElementById('btnStart').disabled = true;
            } else {
                document.getElementById('typingIndicator').style.display = 'none';
                document.getElementById('progressText').style.display = 'none';
            }

        } catch(e) {
            console.log('Status kontrol hatası:', e);
        }
    }, 3000);

    // Log çekme (son gönderilen mesajlar)
    setInterval(async () => {
        try {
            const res = await fetch('/api/logs');
            const data = await res.json();
            if (data.logs && data.logs.length > 0) {
                data.logs.forEach(l => addLog(l));
            }
        } catch(e) {}
    }, 3500);
</script>
</body>
</html>
`;
    res.send(html);
});

// ========== API ==========

app.post('/api/start', (req, res) => {
    const { speed, target, messages } = req.body;
    if (!isReady || !sock) return res.json({ success: false, error: 'WhatsApp bağlı değil' });
    if (!target) return res.json({ success: false, error: 'Hedef yok' });
    if (!messages || !messages.length) return res.json({ success: false, error: 'Mesaj yok' });

    spamSpeed = parseInt(speed) || 3000;
    targetChatId = target;
    messageList = messages.filter(m => m.trim());
    res.json({ success: startSpam() });
});

app.post('/api/stop', (req, res) => {
    stopSpam();
    res.json({ success: true });
});

// Log kuyruğu (son 50 mesaj)
const logQueue = [];
app.get('/api/logs', (req, res) => {
    res.json({ logs: logQueue.splice(0) });
});

function pushLog(msg) {
    logQueue.push(msg);
    if (logQueue.length > 50) logQueue.shift();
}

app.get('/api/status', (req, res) => {
    res.json({
        isReady,
        qr: qrCodeData,
        spamActive,
        spamSpeed,
        targetChatId,
        messageCount: messageList.length,
        currentIndex: currentMessageIndex,
    });
});

app.post('/api/refreshqr', (req, res) => {
    qrCodeData = null;
    isReady = false;
    if (sock) {
        try { sock.end(); } catch (_) {}
        sock = null;
    }
    setTimeout(() => connectToWhatsApp(), 1000);
    res.json({ success: true });
});

app.get('/api/chats', async (req, res) => {
    if (!isReady || !sock) return res.json({ success: false, error: 'Bağlı değil' });
    try {
        const groups = await sock.groupFetchAllParticipating();
        const chatList = Object.keys(groups).map(key => ({
            id: key,
            name: groups[key].subject || 'Grup',
        }));
        res.json({ success: true, chats: chatList });
    } catch (e) {
        res.json({ success: false, error: e.message });
    }
});

// ========== SERVER ==========

app.listen(PORT, '0.0.0.0', () => {
    console.log(`🌐 Server: http://localhost:${PORT}`);
    console.log('📱 WhatsApp başlatılıyor...');
    connectToWhatsApp();
});

process.on('uncaughtException', (err) => console.error('[uncaughtException]', err.message));
process.on('unhandledRejection', (err) => console.error('[unhandledRejection]', err));

process.on('SIGINT', () => {
    stopSpam();
    if (sock) { try { sock.end(); } catch (_) {} }
    process.exit(0);
});

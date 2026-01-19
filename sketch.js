// ==== 設定エリア（しきい値） ====
const RANGES = [
    { id: 'S', max: 50.0, class: 'status-s', voice: 'Sサイズ' },
    { id: 'M', max: 70.0, class: 'status-m', voice: 'Mサイズ' },
    { id: 'L', max: 999.0, class: 'status-l', voice: 'Lサイズ' }
];
// =============================

const connectBtn = document.getElementById('connectBtn');
const weightDisplay = document.getElementById('weightDisplay');
const rankDisplay = document.getElementById('rankDisplay');
const app = document.getElementById('app');
const rawValSpan = document.getElementById('rawVal');
const calcModeSelect = document.getElementById('calcMode');
const endianModeSelect = document.getElementById('endianMode');

let bluetoothDevice;
let lastWeight = 0;
let stableCount = 0;

// RENPHO等のサービスUUID (汎用的な候補)
const SERVICE_UUIDS = [0xFFF0, 0x181D]; // 独自規格と標準規格

connectBtn.addEventListener('click', async () => {
    try {
        speak('接続します'); // iOSでの音声有効化トリガー
        
        console.log('デバイス検索中...');
        bluetoothDevice = await navigator.bluetooth.requestDevice({
            acceptAllDevices: true,
            optionalServices: [0xFFF0, 0x181D, '0000fff0-0000-1000-8000-00805f9b34fb']
        });

        const server = await bluetoothDevice.gatt.connect();
        console.log('接続成功');

        // サービスを探す（0xFFF0がだめなら0x181Dを試すなど）
        let service;
        try {
            service = await server.getPrimaryService(0xFFF0);
        } catch(e) {
            console.log('0xFFF0が見つかりません。標準規格を試します。');
            service = await server.getPrimaryService(0x181D);
        }

        // 特性(Characteristic)を取得
        // 一般的な候補をいくつか試す
        const characteristics = await service.getCharacteristics();
        if (characteristics.length > 0) {
            // 通知(Notify)が可能なものを探して接続
            const char = characteristics.find(c => c.properties.notify);
            if (char) {
                await char.startNotifications();
                char.addEventListener('characteristicvaluechanged', handleData);
                connectBtn.textContent = "接続済み";
                connectBtn.style.backgroundColor = "#4CAF50";
            } else {
                alert('通知可能なデータが見つかりませんでした');
            }
        }

    } catch (error) {
        console.error(error);
        alert('接続エラー: ' + error);
    }
});

function handleData(event) {
    const value = event.target.value;
    const data = new Uint8Array(value.buffer);
    
    // データ長チェック（短すぎる場合は無視）
    if (data.length < 2) return;

    // --- 計算ロジック ---
    // 多くの体重計は特定のバイト位置（例えば2番目と3番目）に重量データを持つ
    // 配列のどこに数値があるか不明な場合が多いが、RENPHOは [Header, High, Low, ...] が多い
    
    // ユーザー設定の読み込み
    const endian = endianModeSelect.value;
    const mode = calcModeSelect.value;

    // データの抽出（決め打ちでindex 2, 3 を参照するが、モデルにより 1,2 の場合もある）
    // 配列が長い場合は後ろの方にある可能性もあるが、ここでは代表的な位置を使用
    let highIndex = 2;
    let lowIndex = 3;

    // データが短い場合（標準規格など）は位置をずらす
    if (data.length <= 4) {
        highIndex = 1;
        lowIndex = 2;
    }
    // さらに短い場合
    if (data.length <= 2) {
        highIndex = 0;
        lowIndex = 1;
    }

    let rawVal = 0;
    if (endian === 'big') {
        rawVal = (data[highIndex] << 8) + data[lowIndex];
    } else {
        rawVal = (data[lowIndex] << 8) + data[highIndex];
    }

    // 生値を画面に表示（デバッグ用）
    rawValSpan.innerText = rawVal;

    // 補正計算
    let weight = 0;
    switch(mode) {
        case 'div100': weight = rawVal / 100; break;
        case 'div20':  weight = rawVal / 20; break; // RENPHOで多いパターン(0.05kg単位)
        case 'div10':  weight = rawVal / 10; break;
        case 'div1':   weight = rawVal; break;
    }

    updateUI(weight);
}

function updateUI(weight) {
    // 異常値フィルター（300kg超えなどは無視）
    if (weight > 300 || weight < 0) return;

    weightDisplay.innerText = weight.toFixed(2);

    // 安定判定（前回と同じ数値が続いたら確定とする）
    if (Math.abs(lastWeight - weight) < 0.05) {
        stableCount++;
    } else {
        stableCount = 0;
        resetRank();
    }
    lastWeight = weight;

    // 数回連続で同じ値なら安定とみなす
    if (stableCount > 10) { 
        determineRank(weight);
    }
}

function determineRank(weight) {
    // 既に読み上げた値と同じなら無視（連続発話防止）
    const lastSpoken = parseFloat(app.getAttribute('data-last-spoken') || 0);
    if (Math.abs(lastSpoken - weight) < 0.1) return;

    let currentRank = null;
    for (const range of RANGES) {
        if (weight < range.max) {
            currentRank = range;
            break;
        }
    }

    if (currentRank) {
        app.className = currentRank.class;
        rankDisplay.innerText = currentRank.id;

        // 小数点以下の読み上げを自然に
        // 例: 65.0 -> 65キロ、65.5 -> 65点5キロ
        const intPart = Math.floor(weight);
        const decPart = Math.round((weight % 1) * 10);
        
        let readText = `${currentRank.voice}、${intPart}キロ`;
        if (decPart > 0) {
            readText = `${currentRank.voice}、${intPart}点${decPart}キロ`;
        }

        speak(readText);
        app.setAttribute('data-last-spoken', weight.toFixed(2));
    }
}

function resetRank() {
    app.className = 'status-waiting';
    rankDisplay.innerText = '計測中...';
}

function speak(text) {
    if (window.speechSynthesis.speaking) return;
    const uttr = new SpeechSynthesisUtterance(text);
    uttr.lang = "ja-JP";
    uttr.rate = 1.2;
    window.speechSynthesis.speak(uttr);
}
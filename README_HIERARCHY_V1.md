# 階層活動圖編輯器 V1

## 安裝與執行

編輯器與 Node 伺服器的 runtime 要求為 Node.js 18 以上。Windows 上執行完整測試建議使用 Node.js 22 以上。專案沒有需要額外安裝的 npm 套件。

```powershell
npm start
```

在瀏覽器開啟 http://127.0.0.1:8080/。也可用 `python server.py --port 8080` 啟動 Python 伺服器。

## 操作方式

1. 用「匯入檔」載入 `samples/hierarchy/` 內的範例。
2. 右鍵點擊節點，選 **Create Subactivity Rooted Here**。系統以該節點為入口，沿圖上的連線計算合法區域。
3. 右鍵點擊虛線框。**Create Enclosing Subactivity** 在其外建立一層，並在父階層允許時擴張。**Create Nested Subactivity** 在其內建立一層，初始成員與入口相同。相同成員可以出現在不同層。
   左鍵選取虛線框時，側欄顯示入口、成員數與 ID。此時按 Delete 或 Backspace 會保留圖上的節點與連線。
4. 選 **Modify Subactivity** 進入成員編輯模式。外框呈紫色，節點狀態如下。

| 顏色 | 意義 |
|---|---|
| 橘 | 目前在草稿內，可移除 |
| 綠 | 目前在草稿外，可加入 |
| 藍 | 目前在草稿內，必須保留 |
| 原色 | 目前在草稿外，無法加入 |

5. 點擊節點增減成員。系統會重新計算候選節點與暫定入口，外框維持原本的位置與大小。草稿期間，其他圖編輯和文件操作暫停，可用 Tab、Enter 操作草稿選單。
6. 右鍵點擊紫色外框。**Accept Update** 會驗證、更新正式成員與入口、重算邊界及介面，並儲存。若驗證失敗，畫面顯示原因並留在編輯模式。**Reject Update** 或 **Esc** 會捨棄草稿。
7. 點「儲存」或按 **Ctrl+S** 儲存建立、解除等其他操作，再用「開啟」載入。同一份完整資料也能透過匯出／匯入 JSON 搬移。右鍵外框的 **Remove Subactivity** 會解除該層；節點、連線和子階層會保留，子階層會連到上一層。可用復原撤銷。

## 範例

| 檔案 | 用途 |
|---|---|
| `sequence.json` | 從 A2 建立最大循序區域，逐一從首尾增減。 |
| `alternative.json` | Decision、兩條替代分支與 Merge。 |
| `parallel.json` | 完整 Fork/Join，以及限制跨邊界的同步分支。 |
| `nested.json` | 已儲存的三層階層，內兩層成員相同，可直接匯入。 |
| `object-flow.json` | 控制流與物件流並存。從 A 建立後移除 Y，可檢查一條輸入和一條輸出物件流。 |
| `side-entry.json` | B 的下游有外部控制入口，建立時只納入 B。 |

## 資料與整合

`public/js/hierarchy.js` 負責圖分析、建立與驗證，`hierarchy-ui.js` 負責畫面與草稿。正式資料透過現有的 JSON 序列化及編輯器儲存流程持久化。成員由節點 ID 決定，外框由正式成員的座標重建。

流程代數整合可使用 `ActivityHierarchy.conversionData(doc)`。它回傳獨立的 `nodes`、`edges`、`hierarchies` 及 `processAlgebraSynchronized`，並重建邊界連線與輸入輸出。建立、確認修改或解除階層時，同步旗標會設為 `false`。一般圖編輯若改變階層中節點的類型、相關控制流／物件流的端點或其他相關語意，也會使旗標失效；移動節點、改變框線或重新路由不影響旗標。階層記錄保留控制流與物件流的 ID、原始類型、方向及端點。

### 支援範圍與限制

- 不具明確 Fork 的 Action 回饋（例如 `X → A → B → A`）會保留原有循環與連線，並依結構上的單入口規則驗證。這種圖型無法單靠輸入數量區分一般回饋與隱含 token 同步。若需要明確表示同步或替代路徑，請在圖中使用 Join 或 Merge。

- 支援單一入口、合法的多出口、Decision/Merge、完整 Fork/Join、物件流邊界與多層巢狀。匯入時會將 `ForkNode`／`JoinNode` 正規化為 `fork`／`join`。
- 包住 Fork 時，若通往共同 Join 的分支起點分落框內外，編輯器會阻止修改並指出 Fork 與 Join。若 Join 本身混用框內與框外控制輸入，也會拒絕。當 Join 在框外、兩條分支的跨界連線都保留時，兩條分支可以在不同位置出框。這是保守的結構分析，複雜迴圈或繞行路徑可能需要較小的區域。完整 token 語意、通用 Join 條件、取消和例外語意超出本次範圍。
- 外框使用現有座標的圓角矩形。圖形密集時，節點仍可優先選取；框線重疊時選取距游標最近的框，透明點擊寬度固定為 12 個畫面像素。版面和節點位置由原編輯器管理。
- 本模組提供後續轉換所需資料。Process Algebra 轉換、CallBehaviorAction、完整 pin 合成和自動拆分屬於後續工作。

## 測試

```powershell
npm test
node tools/test-hierarchy-browser.cjs
```

瀏覽器腳本需要 Node.js 22 以上、已啟用的全域 WebSocket，以及支援無頭模式與 Chrome DevTools Protocol 的 Chrome 或 Chromium，會啟動無頭瀏覽器和本機伺服器，使用獨立的瀏覽器設定及暫存儲存目錄。Windows 預設尋找標準安裝路徑的 Chrome，其他平台預設執行 `chromium`。可用 `CHROME_PATH` 指定瀏覽器執行檔，例如在 PowerShell 設定 `$env:CHROME_PATH = 'C:\path\to\chrome.exe'`。

macOS 使用 Google Chrome 時，可在專案根目錄執行以下指令。

```bash
CHROME_PATH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' node tools/test-hierarchy-browser.cjs
```

最新結果為 **122/122 Node 自動測試通過**（含 29 項階層與儲存測試），**24/24 Chrome 階層驗收通過**，兩項 bug 回歸也通過。執行版本與逐項結果見 [驗收報告](HIERARCHY_ACCEPTANCE_REPORT.md)。


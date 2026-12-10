# 階層活動圖 V1 驗收報告

唯一驗收依據為老師的原始作業規範 `TaskCreatingAndModifyingHierarchicalActivityDiagrams_IP.docx`，已重新閱讀完整第 1 至 21 節。

## 執行結果

| 測試 | 執行方式 | 通過 | 失敗 |
|---|---|---:|---:|
| 前一輪完整基準 | `npm test` | 119 | 0 |
| 先前 V1 完整套件 | `npm test` | 120 | 0 |
| 本輪完整套件 | `npm test` | 122 | 0 |
| 本輪階層與儲存測試（包含於 122 項） | `node --test tests/hierarchy.test.js tests/hierarchy-storage.test.js` | 29 | 0 |
| 本輪第 19 節瀏覽器驗收 | `node tools/test-hierarchy-browser.cjs` | 24 | 0 |
| 本輪瀏覽器 bug 回歸（P1、P2） | `node tools/test-hierarchy-browser.cjs` | 2 | 0 |

本輪於 2026-12-10 在以 `c999e7a` 為基礎、已套用修正的工作目錄重跑。Node 測試使用 Node.js v20.19.5，瀏覽器驗收使用 Node.js v22.24.0 與 Chrome 158.0.8127.108。

瀏覽器使用實際 Chrome 滑鼠與鍵盤事件、既有匯入處理和本機 REST 儲存。另驗證三層巢狀範例匯入。測試中暫時移除一條圖邊以觸發確認時的重新驗證，復原連線後再成功提交。儲存驗收清除了瀏覽器本機儲存，並由伺服器重新載入四層階層。

## 兩項 bug 重測

| 案例 | 重測操作 | 結果 |
|---|---|---|
| P1 選取虛線後按 Delete 誤刪先前節點 | 匯入 `side-entry.json`，以 B 建立子活動。先選 X，再選 B 的虛線框，依序按 Delete、Backspace。重新選 X 後再按 Delete。 | **通過**。選取虛線框時，側欄顯示子活動，X、連線 `e3` 與階層資料均保留。重新選取 X 後，Delete 正常刪除 X 和 `e3`，B 的子活動保留。 |
| P2 `ForkNode`／`JoinNode` 匯入被當成 Action | 將 `parallel.json` 暫存副本中的 F、J 類型改為 `ForkNode`、`JoinNode`，透過檔案輸入匯入。從 F 建立子活動，在草稿依序嘗試移除 D、J、C，再選 **Accept Update**。 | **通過**。F、J 正規化為 `fork`、`join`。C 仍是固定成員，嘗試移除時顯示 Fork F 與 Join J 的同步限制。確認後，伺服器 JSON 只保存合法成員 B、C、F。 |

P1 與 P2 對應瀏覽器腳本的 `PASS P1`、`PASS P2`。Node 測試另驗證 `ForkNode`／`JoinNode` 的平行分支規則，以及組員新增的 `AcceptEventAction`、`SendSignalAction`、`ExceptionHandler` 在匯出和重開後仍保留類型。

## 最終核對與剩餘限制

依 DOCX，Rule A–H（8/8）、必要資料欄位（11/11）、瀏覽器驗收（24/24）、交付項目（12/12）均已在下表所示範圍核對。第 20.11 項的交付是階層與流介面資料，完整流程代數轉換與 token 執行超出作業範圍。

| Requirement | Status | Implementation | Test Evidence | Notes |
|---|---|---|---|---|
| 不具明確 Fork 的 Action 回饋與同步分類 | PARTIAL | 保留一般循環和完整控制流圖，不從輸入數量推定 token 同步 | `untyped Action feedback preserves all flows without inferring token synchronization` | `X → A → B → A` 可形成結構上的單入口區域，測試也核對縮成 `{A}` 時的兩入一出。若建模意圖是隱含同步，編輯器無法由這個圖型證明其 token 語意；應明示 Join 或 Merge。 |
| 測試工具版本及啟動錯誤 | PASS | Browser E2E 前置檢查與 Chrome 啟動診斷 | 先前於 Node.js v24.19.0、Chrome 158.0.8127.108 驗證，停用全域 WebSocket 時得到明確錯誤 | 編輯器 runtime Node.js 18+。Browser E2E 需要 Node.js 22+、可用的全域 WebSocket 及支援無頭模式／CDP 的 Chrome 或 Chromium。 |

## 前一輪獨立 QA 重判

依老師的 DOCX 第 1 至 21 節逐項核對，以下紀錄各項測試涵蓋的範圍。

| Requirement | Status | Implementation | Test Evidence | Notes |
|---|---|---|---|---|
| 匯入階層森林完整性 | PASS | `model.normalize`、`validateDocument`、`editor.loadInput` | malformed saved hierarchy collections、saved hierarchy validation、Chrome QA invalid import | 拒絕格式錯誤、循環、孤兒、重複 ID／成員與無祖先關係的重疊，保留原本開啟的圖。 |
| 區分明示 Join、Action 的可能同步及替代匯流 | PASS | `parallelGroups`、`validate`、`maximal` | distinct control inputs、shared downstream Join、alternative inputs after a common Merge、Chrome 15–17、21 | 比對分支各自可到達的控制輸入，Merge 後相同的輸入集合不視為獨立同步來源。複雜 UML token 語意仍超出範圍。 |
| 最大區域的獨立子集檢查 | PASS | `maximal` 與 `validate` | maximal regions match exhaustive subset validation，固定種子 80 個圖、480 個根 | 比對所有候選子集，檢查沒有可再包含的合法超集。這驗證小圖上演算法相對於驗證器的行為。 |
| 縮小後的外框點擊範圍 | PASS | `vector-effect="non-scaling-stroke"` 與 `boundaryAt` | Chrome 7、QA low zoom | 外框保有 12 個畫面像素寬的透明線，仍可分別選取外層和內層。 |
| StructuredActivityNode 類型保存 | PASS | `normType` 接受原始名稱與正規化名稱 | canonical StructuredActivityNode type survives saving and reopening | 重開後保留 structuredactivity；同時核對 FlowFinal。 |
| 同一頁面連續儲存的順序 | PASS | `storage.save` 依文件排隊、`editor.save` 比對送出快照 | successive hierarchy saves for one document、Chrome 22、24 | 避免較慢的舊寫入覆蓋新階層。跨分頁或跨使用者衝突尚未驗證。 |
| 其他組尚未接入的選單與流程代數轉換器 | NOT VERIFIED | 現有選單整合及 `conversionData` | 現有選單與資料介面已測；外部模組未提供 | 第 20.11 項只驗收資料介面。 |


## 最後一輪定向 QA

| Requirement | Status | Implementation | Test Evidence | Notes |
|---|---|---|---|---|
| 不等長的合法平行分支邊界 | PASS | `validate`、`refresh`，沿用現有結構規則 | `unequal branch cuts retain two distinct exits to the external synchronization` | 區域 {F,B,C,D} 保留 C→E 和 D→J 兩個獨立出口。E→J 留在圖上，J 在框外收齊兩條控制流。確認、序列化及重開均保留流 ID、來源、目的地和方向。 |
| 無法安全封裝的平行案例 | PASS | `parallelGroups`、`splitParallelGroup`、`validate` | 同一模型測試的兩個反例、瀏覽器第 16、17、21 項 | 單側分支起點跨框，或把仍有框外輸入的 Join 納入，均會拒絕。 |
| 草稿期間隔離正式圖資料 | PASS | `setDraft`、表單事件捕捉、`editor.mutate` 及載入／儲存／復原／畫布入口 | Chrome targeted QA、22、23 | 攔截輸入或變更事件及快捷鍵，工具列和屬性面板退出 Tab 順序。測試比對完整正式 JSON、外框與取消後恢復的控制項，並用 Tab／Enter 操作草稿選單。 |
| 一般圖編輯使同步旗標失效 | PASS | `editor.commit` 比對 `semanticSignature` | `hierarchy synchronization signature tracks meaning rather than layout`、Chrome targeted QA | 比對階層與成員相關節點、內外邊的語意。實測更改節點類型使旗標變為 false，移動節點保持原值。模型測試另涵蓋流類型、端點、標籤與純路由編輯。 |

## 第 6 節：Rule A–H

| Requirement | Status | Implementation | Test Evidence | Notes |
|---|---|---|---|---|
| A 單一入口 | PASS | `hierarchy.js` 的 `validate`、`entry`、`maximal` | 模型 side entry、sequence edits；Chrome 12–14 | 外部控制流只能進入指定入口。 |
| B 不跨父階層 | PASS | `validate` 的父層子集檢查 | 模型 nested equal regions；Chrome 3、20 | 獨立於節點位置。 |
| C 避免吸收其他分支的 Join | PASS | `validate` 的 Join 控制輸入檢查 | 本輪模型 distinct control inputs、shared downstream Join；Chrome 17 | 排除混用內外部控制輸入的 Join。 |
| D 允許替代分支 | PASS | `walk` 和 `validate` 的可達性與入口檢查 | 模型 decision and merge；Chrome 15 | 移除共同 Decision 造成多入口時會拒絕。 |
| E Fork/Join 結構一致 | PASS | `parallelGroups`、`splitParallelGroup`、`maximal` | 本輪模型 synchronized branches、alternative inputs after a common Merge；Chrome 16、21 | 共享 Join 的分支起點跨框時採保守限制。不等長分支截點可保留兩條獨立出口，框外 Join 仍收到原有控制流。 |
| F 允許多個出口 | PASS | `refresh` 保留所有跨界輸出 | 模型 multiple exits、mixed flow fields；Chrome 18 | 包含多個控制流及物件流輸出；新增不等長分支的兩條出口案例。 |
| G 保存控制流與物件流 | PASS | `type`、`refresh`、既有序列化 | 模型 object flow boundaries、nested serialization；Chrome 19、24 | 驗證 ID、類型與端點。 |
| H 保護既有子階層 | PASS | `validate`、`create`、`accept` | 本輪模型 saved hierarchy validation、siblings partial overlap；Chrome 3–6、20 及 invalid import | 拒絕局部重疊或切割，合法完整收納時更新父子關係。 |

## 第 15 節：必要欄位

下表「模型持久化」指實際執行的 `nested serialization and the conversion interface preserve mixed flow fields` 與 `object flow boundaries and persistence`。Chrome 24 比對整筆重開後的階層記錄。

| Requirement | Status | Implementation | Test Evidence | Notes |
|---|---|---|---|---|
| Unique ID | PASS | `create` → `id` | 模型持久化、Chrome 24 | 重新開啟沿用 ID。 |
| Name | PASS | `create` → `name` | 模型持久化、Chrome 24 | 新建預設為 Subactivity。 |
| Entry node | PASS | `create`、`accept` → `entryNode` | Chrome 12、13、22、24 | 確認後才更新正式入口。 |
| Member nodes | PASS | `create`、`accept` → `memberNodes` | Chrome 2、22、23、24 | 保存節點識別碼。 |
| Parent ID | PASS | `create`、`accept` → `parentId` | 模型持久化、Chrome 3–6、24 | 保存直接父層。 |
| Child IDs | PASS | `refresh` → `childIds` | 模型持久化、Chrome 24 | 從直接父關係重建。 |
| Boundary control flows | PASS | `refresh` → `boundaryControlFlows` | 模型持久化、Chrome 18、22 | 保留方向、來源和目標。 |
| Boundary object flows | PASS | `refresh` → `boundaryObjectFlows` | 模型持久化、Chrome 19 | 原始類型與端點可供後續處理。 |
| Input/output interface | PASS | `refresh` → `interface.inputs/outputs` | 模型持久化、Chrome 18、22 | 保存所有跨界連線，包含不等長平行分支的兩條出口。 |
| Boundary geometry | PASS | `refresh` → `geometry` | Chrome 4、5、22、23、24 | 草稿期間保持，確認後重建。 |
| Saved membership | PASS | `refresh` → `savedMembership` | 模型持久化、Chrome 23、24 | 反映已提交的成員。 |

## 第 19 節：瀏覽器驗收

各列均由 `tools/test-hierarchy-browser.cjs` 實際執行，對應終端輸出的 PASS 編號。

| Requirement | Status | Implementation | Test Evidence | Notes |
|---|---|---|---|---|
| 1 右鍵 Action | PASS | `hierarchy-ui.js` 節點選單 | Chrome 1 | 顯示建立命令。 |
| 2 循序區域 | PASS | `maximal` | Chrome 2 | A2 至 A5。 |
| 3 既有區域內建立 | PASS | `create` 選擇最內層父階層 | Chrome 3 | 成員停在父層界線。 |
| 4 Enclosing | PASS | `create` enclosing | Chrome 4 | 出現外框並擴張至 A5。 |
| 5 Nested | PASS | `create` nested | Chrome 5 | 出現內框。 |
| 6 相同成員 | PASS | `create` nested、`validate` | Chrome 6 | 容許同成員父子。 |
| 7 框線附近點選 | PASS | `boundaryAt` | Chrome 7 | 重疊區選最近框，低縮放可命中透明線，節點仍可獨立選。 |
| 8 修改模式 | PASS | `colors`、SVG/CSS | Chrome 8 | 驗證橘、綠、藍及紫框。 |
| 9 移除尾端 | PASS | `proposal`、`candidates` | Chrome 9 | A5 可加回，A4 可移除。 |
| 10 再移除尾端 | PASS | `candidates` | Chrome 10 | A4 可加回，A3 可移除。 |
| 11 加回尾端 | PASS | 修改模式點擊處理 | Chrome 11 | 依序加回 A4、A5。 |
| 12 移除入口 | PASS | `proposal`、草稿入口 | Chrome 12 | 暫定入口變 A3，正式入口保持 A2。 |
| 13 加回入口 | PASS | `proposal`、草稿入口 | Chrome 13 | 暫定入口恢復 A2。 |
| 14 外部側入口 | PASS | `entry`、`validate` | Chrome 14 | 無法加入，點擊顯示原因。 |
| 15 Decision/Merge | PASS | `maximal` | Chrome 15 | 保留完整替代分支。 |
| 16 Fork/Join | PASS | `maximal`、`parallelGroups` | Chrome 16 | 建立完整平行區域。 |
| 17 外部 Join | PASS | `validate` | Chrome 17 | 單分支不能吸收共享 Join。 |
| 18 多個出口 | PASS | `refresh` | Chrome 18 | 保留 Fork 的兩條輸出。 |
| 19 Object Flow | PASS | `type`、`refresh` | Chrome 19 | 保留兩條物件流的 ID、類型及端點。 |
| 20 跨父階層 | PASS | `validate` | Chrome 20 | 父層外加入遭拒。 |
| 21 嘗試拆分 Fork | PASS | `entry`、`splitParallelGroup` | Chrome 21 | 驗證移除共同 Fork 和不安全的部分同步分支。 |
| 22 Accept Update | PASS | `accept`、編輯器交易與儲存 | Chrome 22 | 失敗留在草稿，成功更新入口、邊界及檔案。 |
| 23 Reject Update | PASS | `reject` | Chrome 23 | 成員、入口、外框保持原樣。 |
| 24 Save and Reopen | PASS | 既有 JSON/REST 儲存 | Chrome 24 | 清本機儲存後，由伺服器重開並比對四層。 |

## 第 20 節：12 項交付

| Requirement | Status | Implementation | Test Evidence | Notes |
|---|---|---|---|---|
| 1 整合既有瀏覽器編輯器 | PASS | `editor.js`、`hierarchy-ui.js` | Chrome 1–24，既有套件通過 | 保留編輯器原始流程。 |
| 2 以節點為根的命令 | PASS | 節點選單、`create` | Chrome 1–3 | 支援普通 Action。 |
| 3 Enclosing 與 Nested | PASS | 邊界選單、`create` | Chrome 4–6 | 可多層建立。 |
| 4 合法區域圖分析 | PASS | `maximal`、`validate` | Rule A–H 模型測試、Chrome 14–21 | 保守處理同步跨界。 |
| 5 外框與選取 | PASS | `markup`、`boundaryAt` | Chrome 5–7 | 重疊點擊區的最近框判定。 |
| 6 三色成員編輯 | PASS | `colors`、樣式 | Chrome 8 | 實際檢查 SVG 填色。 |
| 7 自動重算資格 | PASS | 點擊草稿、`candidates` | Chrome 9–13 | 每次編輯重算。 |
| 8 確認與取消 | PASS | `accept`、`reject` | Chrome 22–23 | 含失敗保留草稿、表單事件與快捷鍵隔離，以及鍵盤操作。 |
| 9 成員與階層持久化 | PASS | 既有 Model、Storage 和 REST | 本輪 Chrome 24、模型持久化、同文件寫入順序測試 | 支援四層重開。 |
| 10 保存兩類流 | PASS | `refresh` 的界面欄位 | Chrome 18–19、模型持久化 | 保存流 ID、類型和端點。 |
| 11 提供流程代數整合介面 | PASS | `ActivityHierarchy.conversionData(doc)` | 模型 nested serialization and conversion interface | 提供資料副本及同步狀態；一般圖編輯按語意差異失效。 |
| 12 驗收示範與限制說明 | PASS | 瀏覽器腳本、README、此報告 | Chrome 24/24，三層範例匯入 | README 列出操作、重跑方式及限制。 |

## 前一輪變更與剩餘範圍

- 修改 `public/js/hierarchy.js`、`public/js/hierarchy-ui.js`、`public/js/editor.js`、`public/js/model.js`、`public/js/layout-engine.js`、`public/js/storage.js`、`tests/hierarchy.test.js`、`tools/test-hierarchy-browser.cjs`、`README_HIERARCHY_V1.md` 及本報告。新增 `tests/hierarchy-storage.test.js`。
- 新增 8 項自動測試和 2 項 Chrome 回歸檢查。重現的缺陷包括非法階層資料被接受或丟棄、Action 的可能同步漏判、Merge 後的同步誤判、節點類型重開遺失、同頁面儲存順序，以及低縮放外框的點擊範圍。
- 對已取得的 DOCX，24 項瀏覽器驗收均有重新執行的通過證據。跨分頁寫入衝突和尚未提供的外部整合未驗證，因此本報告不宣稱所有版本或外部整合均已完成。

## 前一輪收尾變更

修改 hierarchy.js、hierarchy-ui.js、editor.js、階層模型測試、瀏覽器腳本、README 與本報告。新增兩項模型回歸及一組瀏覽器交易與同步檢查。跨分頁寫入衝突及外部流程代數轉換仍未驗證。

import { HISTORY_CATEGORIES } from "./categories";

export function dashboardHtml() {
  const categories = JSON.stringify(HISTORY_CATEGORIES);
  return `<!doctype html>
<html lang="th">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>ATV History Server</title>
  <style>
    :root { color-scheme: dark; font-family: Inter, system-ui, sans-serif; background: #10151d; color: #e8edf4; }
    * { box-sizing: border-box; } body { margin: 0; background: linear-gradient(135deg,#10151d,#172331); min-height: 100vh; }
    .shell { max-width: 1320px; margin: auto; padding: 24px; } .card { background: #182431; border: 1px solid #314354; border-radius: 16px; padding: 20px; box-shadow: 0 18px 50px #0004; }
    h1 { margin: 0 0 6px; } h2 { margin-top: 0; } p { color: #aebdca; } label { display: block; margin: 12px 0 6px; color: #c7d4df; }
    input, select, button { width: 100%; padding: 11px 12px; border-radius: 9px; border: 1px solid #405467; background: #0f1821; color: #eef5fb; font: inherit; }
    button { background: #1c79a8; border-color: #2b9ed3; cursor: pointer; font-weight: 700; } button:hover { background: #2391c3; }
    .login { max-width: 420px; margin: 10vh auto; } .hidden { display: none !important; } .toolbar { display: grid; grid-template-columns: 1.4fr .7fr .7fr auto; gap: 10px; align-items: end; }
    .toolbar button { width: auto; } .muted { color: #9aaebb; font-size: .9rem; } .status { min-height: 24px; color: #f2c879; }
    .table-wrap { overflow: auto; margin-top: 18px; border: 1px solid #314354; border-radius: 12px; } table { border-collapse: collapse; width: 100%; min-width: 900px; }
    th, td { text-align: left; vertical-align: top; padding: 10px; border-bottom: 1px solid #293b4b; } th { background: #203242; position: sticky; top: 0; } td pre { white-space: pre-wrap; word-break: break-word; margin: 0; color: #cfe4f3; max-width: 540px; }
    .top { display: flex; justify-content: space-between; align-items: center; gap: 16px; margin-bottom: 20px; } .logout { width: auto; background: transparent; border-color: #60788a; }
    @media (max-width: 760px) { .shell { padding: 12px; } .toolbar { grid-template-columns: 1fr; } .toolbar button { width: 100%; } .top { align-items: flex-start; flex-direction: column; } }
  </style>
</head>
<body>
  <main class="shell">
    <section id="login" class="card login">
      <h1>ATV History Server</h1><p>คลังประวัติแยกจากระบบ ATV</p>
      <form id="login-form"><label for="password">รหัสผ่าน History Server</label><input id="password" type="password" autocomplete="current-password" required /><button>เข้าสู่ระบบ</button></form>
      <div id="login-status" class="status"></div>
    </section>
    <section id="dashboard" class="hidden">
      <div class="top"><div><h1>ATV History Server</h1><p>ดูข้อมูลประวัติจากคลังภายนอก แยกตามประเภท</p></div><button id="logout" class="logout">ออกจากระบบ</button></div>
      <div class="card">
        <div class="toolbar">
          <div><label for="category">ประเภทประวัติ</label><select id="category"></select></div>
          <div><label for="vehicle">เลขรถ (ถ้าต้องการ)</label><input id="vehicle" type="number" min="1" placeholder="ทั้งหมด" /></div>
          <div><label for="limit">จำนวนรายการ</label><input id="limit" type="number" min="1" max="1000" value="100" /></div>
          <button id="load">โหลดข้อมูล</button>
        </div>
        <div id="status" class="status"></div>
        <div class="table-wrap"><table><thead><tr><th>ID</th><th>Source</th><th>Source record</th><th>รถ</th><th>เวลาเกิดเหตุ</th><th>ผู้ทำรายการ</th><th>Payload</th></tr></thead><tbody id="rows"></tbody></table></div>
      </div>
    </section>
  </main>
<script>
const categories = ${categories};
const login = document.getElementById('login'), dashboard = document.getElementById('dashboard');
const status = document.getElementById('status'), loginStatus = document.getElementById('login-status');
const select = document.getElementById('category'); categories.forEach(c => { const o=document.createElement('option'); o.value=c; o.textContent=c; select.appendChild(o); });
function showDashboard() { login.classList.add('hidden'); dashboard.classList.remove('hidden'); loadHistory(); }
async function sessionCheck() { const r=await fetch('/auth/session'); if (r.ok) showDashboard(); }
document.getElementById('login-form').addEventListener('submit', async e => { e.preventDefault(); loginStatus.textContent='กำลังตรวจสอบ…'; const r=await fetch('/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({password:document.getElementById('password').value})}); if(r.ok){document.getElementById('password').value='';showDashboard();}else{loginStatus.textContent='เข้าสู่ระบบไม่สำเร็จ';} });
document.getElementById('logout').addEventListener('click', async () => { await fetch('/auth/logout',{method:'POST'}); dashboard.classList.add('hidden'); login.classList.remove('hidden'); });
document.getElementById('load').addEventListener('click', loadHistory);
async function loadHistory(){ status.textContent='กำลังโหลด…'; const q=new URLSearchParams({limit:document.getElementById('limit').value||'100'}); const v=document.getElementById('vehicle').value; if(v)q.set('vehicleNumber',v); const r=await fetch('/v1/history/'+encodeURIComponent(select.value)+'?'+q); if(r.status===401){dashboard.classList.add('hidden');login.classList.remove('hidden');return;} const data=await r.json(); if(!r.ok){status.textContent=data.error||'โหลดข้อมูลไม่สำเร็จ';return;} const body=document.getElementById('rows'); body.innerHTML=''; data.records.forEach(x=>{const tr=document.createElement('tr'); const cells=[x.id,x.sourceTable,x.sourceRecordId,x.vehicleNumber??'',x.occurredAt??'',x.actor??'',JSON.stringify(x.payload,null,2)]; cells.forEach((value,i)=>{const td=document.createElement('td'); if(i===6){const pre=document.createElement('pre');pre.textContent=value;td.appendChild(pre);}else td.textContent=value;tr.appendChild(td);});body.appendChild(tr);}); status.textContent='แสดง '+data.records.length+' รายการ';}
sessionCheck();
</script>
</body></html>`;
}

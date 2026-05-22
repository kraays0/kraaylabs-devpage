import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { motion, AnimatePresence } from 'framer-motion';
import { Bot, Code2, LogOut, ShieldCheck, TerminalSquare, Car, Package, Languages } from 'lucide-react';
import './style.css';

const API = 'https://kraaylabs-api.onrender.com';

function Login() {
  const params = new URLSearchParams(window.location.search);
  const error = params.get('error');
  const errorText = {
    no_code: 'Discord kodu gelmedi.',
    not_in_guild: 'Sunucuda değilsin babuş.',
    no_admin_role: 'Yetkiniz yok.',
    auth_failed: 'Discord giriş patladı, ayarları kontrol et.'
  }[error];

return <div className="page center">
  <div className="loginCard">

    <div className="titleWrap">
      <span className="kraay">KRAAY</span>
      <span className="labs">LABS</span>
    </div>

    <p>Panele sadece Discord sunucusunda admin rolü olan ekip girebilir.</p>

    {errorText && <div className="error">{errorText}</div>}

    <a className="discordBtn" href={`${API}/auth/discord`}>
      Discord ile giriş yap
    </a>

  </div>
</div>;
}

function Welcome({ user, onDone }) {
  useEffect(() => {
    const t = setTimeout(async () => {
      await fetch(`${API}/api/welcome-seen`, { method: 'POST', credentials: 'include' });
      onDone();
    }, 2600);
    return () => clearTimeout(t);
  }, []);

  return <motion.div className="welcomeOverlay" initial={{ opacity: 1 }} exit={{ opacity: 0 }}>
    <motion.img src={user.avatar} className="welcomeAvatar" initial={{ scale: .65, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', stiffness: 120 }} />
    <motion.h1 initial={{ y: 18, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ delay: .25 }}>Hoş geldin, {user.globalName}</motion.h1>
    <motion.p initial={{ y: 12, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ delay: .45 }}>KraayLabs panel aktif, reis.</motion.p>
  </motion.div>;
}

function Dashboard({ user, onLogout, page, setPage }) {
  const [logs, setLogs] = useState([]);
  const [itemText, setItemText] = useState('')
const [targetInventory, setTargetInventory] = useState('qb')
const [convertedText, setConvertedText] = useState('')

  async function loadLogs(type) {
    const res = await fetch(`${API}/api/tools/logs/${type}`, {
      credentials: 'include'
    });

    if (!res.ok) return;

    const data = await res.json();
    setLogs(data.logs || []);
  }

  useEffect(() => {
    if (page === 'vehicles') loadLogs('vehicle');
    if (page === 'inventory') loadLogs('inventory');
  }, [page]);
async function uploadTool(e, tool) {
  const file = e.target.files?.[0];
  if (!file) return;

  const formData = new FormData();
  formData.append('file', file);

  const res = await fetch(`${API}/api/tools/${tool}`, {
    method: 'POST',
    credentials: 'include',
    body: formData
  });

  if (!res.ok) {
    const err = await res.json().catch(() => null);
    alert(err?.error || 'İşlem patladı.');
    return;
  }

  const blob = await res.blob();

  const disposition = res.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename="(.+)"/);

  const filename =
    match?.[1] ||
    (tool === 'inventory-webp'
      ? 'inventory_webp.zip'
      : 'vehicle_resource.zip');

  const url = window.URL.createObjectURL(blob);

  const a = document.createElement('a');
  a.href = url;
  a.download = filename;

  document.body.appendChild(a);
  a.click();
  a.remove();

  window.URL.revokeObjectURL(url);

  e.target.value = '';

  if (tool === 'inventory-webp') loadLogs('inventory');
  if (tool === 'vehicle-resource') loadLogs('vehicle');
}

  async function translateFile(e) {
  const file = e.target.files?.[0]
  if (!file) return

  const formData = new FormData()
  formData.append('file', file)

  const res = await fetch(`${API}/api/tools/translate`, {
    method: 'POST',
    credentials: 'include',
    body: formData
  })

if (!res.ok) {
  const err = await res.json().catch(() => null)
  alert(err?.error || 'Çeviri patladı.')
  return
}

  const blob = await res.blob()

  const url = window.URL.createObjectURL(blob)

  const a = document.createElement('a')
  a.href = url
  a.download = `translated_${file.name}`

  document.body.appendChild(a)
  a.click()
  a.remove()

  window.URL.revokeObjectURL(url)
}
async function convertItems() {
  const res = await fetch(`${API}/api/tools/item-convert`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text: itemText,
      target: targetInventory
    })
  })

  const data = await res.json()

  if (!res.ok) {
    alert(data.error || 'Item dönüştürme patladı.')
    return
  }

  setConvertedText(data.output)
}

return <div className="page dashboard">
    <aside>
      <div className="brand">
        <div className="sideTitle">
          <span className="sideKraay">KRAAY</span>
          <span className="sideLabs">LABS</span>
        </div>
      </div>

      <nav>
        <button className={page === 'home' ? 'active' : ''} onClick={() => setPage('home')}>
          <TerminalSquare size={18}/> Ana Sayfa
        </button>

<button className={page === 'tools' ? 'active' : ''} onClick={() => setPage('tools')}>
  <Code2 size={18}/> Araçlar
</button>

        <button>
          <Bot size={18}/> Bot
        </button>

      </nav>

      <button className="logout" onClick={onLogout}>
        <LogOut size={18}/> Çıkış
      </button>
    </aside>

    <main>
      <header>
        <div>
          <h1>
            {page === 'home' && 'Geliştirme Paneli'}
{page === 'tools' && 'Araçlar'}
          </h1>

          <p>
            {page === 'home' && 'Script, bot, lisans ve sistem notlarını buradan toparlayacağız.'}
{page === 'tools' && 'Envanter görsel dönüştürücü ve araç resource hazırlayıcı burada.'}
          </p>
        </div>

        <div className="profile">
          <img src={user.avatar}/>
          <span>{user.globalName}</span>
        </div>
      </header>

      {page === 'home' && (
        <section className="grid">
          <div className="card big">
            <ShieldCheck size={28}/>
            <h2>Yetki doğrulandı</h2>
            <p>Discord admin rolü var. Firestore kaydı tutuluyor, tekrar girişte hoş geldin ekranı çıkmıyor.</p>
          </div>

          <div className="card">
            <Package size={26}/>
            <h3>Envanter</h3>
            <p>Sidebar’dan girip PNG itemlerini WEBP ZIP yapabilirsin.</p>
          </div>

          <div className="card">
            <Car size={26}/>
            <h3>Araçlar</h3>
            <p>vehicles.meta içindeki modelName otomatik spawn kodu ve klasör adı olur.</p>
          </div>
        </section>
      )}

{page === 'tools' && (
  <section className="grid">
    <div className="card toolCard" onClick={() => setPage('inventory')}>
      <Package size={30}/>
      <h3>Envanter</h3>
      <p>Item converter ve PNG → WEBP araçları burada.</p>
      <button className="uploadBtn">Aç</button>
    </div>

    <div className="card toolCard" onClick={() => setPage('vehicles')}>
      <Car size={30}/>
      <h3>Araç Resource</h3>
      <p>vehicles.meta içinden FiveM resource hazırla.</p>
      <button className="uploadBtn">Aç</button>
    </div>

    <div className="card toolCard" onClick={() => setPage('translate')}>
      <Languages size={30}/>
      <h3>Türkçeleştirme</h3>
      <p>Locale/config/script dosyasını kod bozmadan çevir.</p>
      <button className="uploadBtn">Aç</button>
    </div>
  </section>
)}

{page === 'translate' && (
  <section className="toolPage">
    <div className="card toolCard wide">
      <Languages size={30}/>
      <h2>Türkçeleştirme</h2>
      <p>Locale, config ve script dosyalarını kod yapısını bozmadan Türkçeleştirir.</p>

      <label className="uploadBtn">
        Dosya Yükle
        <input
          type="file"
          accept=".lua,.js,.json,.ts,.jsx,.tsx"
          onChange={translateFile}
          hidden
        />
      </label>
    </div>
  </section>
)}

      {page === 'inventory' && (
        <section className="toolPage">
          <div className="card toolCard wide">
            <Package size={30}/>
            <h2>Envanter ZIP Yükle</h2>
            <p>ZIP içindeki PNG dosyaları WEBP yapılır. Çıktı tekrar ZIP olarak iner.</p>

            <label className="uploadBtn">
              ZIP Yükle
              <input
                type="file"
                accept=".zip"
                onChange={(e) => uploadTool(e, 'inventory-webp')}
                hidden
              />
            </label>
          </div>

          <div className="card toolCard wide">
  <Package size={30}/>
  <h2>Item Format Converter</h2>
  <p>QBCore / QS / OX / TGIANN formatına çevirir.</p>

  <textarea
    className="toolTextarea"
    value={itemText}
    onChange={(e) => {
      setItemText(e.target.value)
      if (!e.target.value.trim()) setConvertedText('')
    }}
    placeholder="Item kodlarını buraya yapıştır..."
  />

  <select
    className="toolSelect"
    value={targetInventory}
    onChange={(e) => setTargetInventory(e.target.value)}
  >
    <option value="qb">QBCore</option>
    <option value="qs">QS Inventory</option>
    <option value="ox">ox_inventory</option>
    <option value="tgiann">tgiann</option>
  </select>

  <button className="uploadBtn" onClick={convertItems}>
    Dönüştür
  </button>

  {convertedText && (
    <pre className="convertedBox">{convertedText}</pre>
  )}
</div>

          <ToolLogs logs={logs} />
        </section>
      )}

      {page === 'vehicles' && (
        <section className="toolPage">
          <div className="card toolCard wide">
            <Car size={30}/>
            <h2>Araç ZIP Yükle</h2>
            <p>vehicles.meta içindeki modelName klasör adı, spawn kodu ve ZIP adı yapılır.</p>

            <label className="uploadBtn">
              ZIP Yükle
              <input
                type="file"
                accept=".zip"
                onChange={(e) => uploadTool(e, 'vehicle-resource')}
                hidden
              />
            </label>
          </div>

          <ToolLogs logs={logs} />
        </section>
      )}
    </main>
  </div>;
}

function ToolLogs({ logs }) {
  function downloadLog(id) {
    window.open(`${API}/api/tools/download/${id}`, '_blank')
  }

  return <div className="card wide">
    <h2>Geçmiş İşlemler</h2>

    {logs.length === 0 && (
      <p>Henüz işlem yok babuş.</p>
    )}

    <div className="logList">
      {logs.map((log) => (
        <div className="logItem" key={log.id}>
          <div>
            <strong>{log.outputName}</strong>
            <span>{log.originalName}</span>
          </div>

          <div className="logRight">
            <small>{log.createdByName}</small>
            <small>{log.createdAtText}</small>
            <button className="miniBtn" onClick={() => downloadLog(log.id)}>
              İndir
            </button>
          </div>
        </div>
      ))}
    </div>
  </div>;
}

function App() {
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState(null);
  const [showWelcome, setShowWelcome] = useState(false);
  const [page, setPage] = useState('home');

  async function loadMe() {
    try {
      const res = await fetch(`${API}/api/me`, { credentials: 'include' });
      if (!res.ok) throw new Error('no auth');
      const data = await res.json();
      setUser(data.user);
      setShowWelcome(data.user.firstLogin && !data.user.welcomeSeen);
    } catch {
      setUser(null);
    } finally { setLoading(false); }
  }

  useEffect(() => { loadMe(); }, []);

  async function logout() {
    await fetch(`${API}/api/logout`, { method: 'POST', credentials: 'include' });
    setUser(null);
  }

  if (loading) return <div className="page center"><div className="loader"/></div>;
  if (!user) return <Login/>;

  return <>
    <Dashboard user={user} onLogout={logout} page={page} setPage={setPage}/>
    <AnimatePresence>{showWelcome && <Welcome user={user} onDone={() => setShowWelcome(false)}/>}</AnimatePresence>
  </>;
}

createRoot(document.getElementById('root')).render(<App/>);

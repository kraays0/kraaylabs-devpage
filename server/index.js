import 'dotenv/config';
import express from 'express';
import session from 'express-session';
import cors from 'cors';
import axios from 'axios';
import admin from 'firebase-admin';
import OpenAI from 'openai'
import multer from 'multer'
import AdmZip from 'adm-zip'
import sharp from 'sharp'
import fs from 'fs-extra'
import path from 'path'
import os from 'os'


const app = express();
const PORT = Number(process.env.PORT || 3001);
const CLIENT_URL = process.env.CLIENT_URL || 'http://localhost:5173';

const upload = multer({
  dest: path.join(os.tmpdir(), 'kraaylabs_uploads'),
  limits: {
    fileSize: 1024 * 1024 * 500 // 500MB
  }
})

function safeName(name) {
  return String(name)
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
}

if (!process.env.FIREBASE_SERVICE_ACCOUNT) {
  throw new Error('FIREBASE_SERVICE_ACCOUNT .env içinde yok. Firebase Admin SDK service account JSON lazım.');
}

const serviceAccountRaw = process.env.FIREBASE_SERVICE_ACCOUNT

let serviceAccount

if (serviceAccountRaw.startsWith('./') || serviceAccountRaw.endsWith('.json')) {
  serviceAccount = JSON.parse(fs.readFileSync(serviceAccountRaw, 'utf8'))
} else {
  serviceAccount = JSON.parse(serviceAccountRaw)
}
admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
const db = admin.firestore();
const openai = new OpenAI({
  baseURL: 'https://openrouter.ai/api/v1',
  apiKey: process.env.OPENROUTER_API_KEY
})

const STORAGE_DIR = path.join(process.cwd(), 'storage', 'tools')

async function saveToolZip(buffer, fileName) {
  await fs.ensureDir(STORAGE_DIR)
  const safeFile = safeName(fileName.replace('.zip', '')) + '.zip'
  const fullPath = path.join(STORAGE_DIR, safeFile)
  await fs.writeFile(fullPath, buffer)
  return safeFile
}


app.use(cors({
  origin: CLIENT_URL,
  credentials: true,
  exposedHeaders: ['Content-Disposition'],
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));
app.use(express.json());
app.set('trust proxy', 1)

app.use(session({
  proxy: true,
  name: 'kraaylabs.sid',
  secret: process.env.SESSION_SECRET || 'dev_secret_change_me',
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'none',
    secure: true,
    maxAge: 1000 * 60 * 60 * 24 * 7
  }
}));

app.get('/api/tools/download/:id', async (req, res) => {
  try {
    if (!req.session.user) {
      return res.status(401).json({ error: 'Giriş yok.' })
    }

    const doc = await db.collection('toolLogs').doc(req.params.id).get()

    if (!doc.exists) {
      return res.status(404).json({ error: 'Log bulunamadı.' })
    }

    const data = doc.data()

    if (!data.storedFileName) {
      return res.status(404).json({ error: 'Dosya kaydı yok.' })
    }

    const filePath = path.join(STORAGE_DIR, data.storedFileName)

    if (!await fs.pathExists(filePath)) {
      return res.status(404).json({ error: 'Dosya sunucudan silinmiş.' })
    }

    return res.download(
      filePath,
      data.outputName || data.storedFileName
    )
  } catch (err) {
    console.error(err)
    return res.status(500).json({ error: 'İndirme patladı.' })
  }
})

function requireAuth(req, res, next) {
  if (!req.session?.user) return res.status(401).json({ ok: false, message: 'Giriş yok' });
  next();
}

app.get('/auth/discord', (req, res) => {
  const params = new URLSearchParams({
    client_id: process.env.DISCORD_CLIENT_ID,
    redirect_uri: process.env.DISCORD_REDIRECT_URI,
    response_type: 'code',
    scope: 'identify guilds'
  });
  res.redirect(`https://discord.com/oauth2/authorize?${params.toString()}`);
});

app.get('/auth/discord/callback', async (req, res) => {
  try {
    const code = req.query.code;
    if (!code) return res.redirect(`${CLIENT_URL}/login?error=no_code`);

    const tokenRes = await axios.post('https://discord.com/api/oauth2/token', new URLSearchParams({
      client_id: process.env.DISCORD_CLIENT_ID,
      client_secret: process.env.DISCORD_CLIENT_SECRET,
      grant_type: 'authorization_code',
      code,
      redirect_uri: process.env.DISCORD_REDIRECT_URI
    }), { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });

    const accessToken = tokenRes.data.access_token;
    const userRes = await axios.get('https://discord.com/api/users/@me', {
      headers: { Authorization: `Bearer ${accessToken}` }
    });

    const discordUser = userRes.data;

    // Bot token ile guild member çekiyoruz. Bu sayede gerçekten sunucuda mı ve rolü var mı net bakıyoruz.
    const memberRes = await axios.get(
      `https://discord.com/api/guilds/${process.env.DISCORD_GUILD_ID}/members/${discordUser.id}`,
      { headers: { Authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}` } }
    ).catch(() => null);

    if (!memberRes?.data) return res.redirect(`${CLIENT_URL}/login?error=not_in_guild`);

    const roles = memberRes.data.roles || [];
    const isAdmin = roles.includes(process.env.DISCORD_ADMIN_ROLE_ID);
    if (!isAdmin) return res.redirect(`${CLIENT_URL}/login?error=no_admin_role`);

    const avatar = discordUser.avatar
      ? `https://cdn.discordapp.com/avatars/${discordUser.id}/${discordUser.avatar}.png?size=256`
      : `https://cdn.discordapp.com/embed/avatars/${Number(discordUser.discriminator || 0) % 5}.png`;

    const ref = db.collection('kraaylabsUsers').doc(discordUser.id);
    const snap = await ref.get();
    const firstLogin = !snap.exists || snap.data()?.welcomeSeen !== true;

    await ref.set({
      discordId: discordUser.id,
      username: discordUser.username,
      globalName: discordUser.global_name || discordUser.username,
      avatar,
      roles,
      isAdmin: true,
      lastLoginAt: admin.firestore.FieldValue.serverTimestamp(),
      createdAt: snap.exists ? snap.data().createdAt : admin.firestore.FieldValue.serverTimestamp(),
      welcomeSeen: snap.exists ? snap.data().welcomeSeen === true : false
    }, { merge: true });

    req.session.user = {
      discordId: discordUser.id,
      username: discordUser.username,
      globalName: discordUser.global_name || discordUser.username,
      avatar,
      isAdmin: true,
      firstLogin
    };

    res.redirect(CLIENT_URL);
  } catch (err) {
    console.error(err?.response?.data || err.message);
    res.redirect(`${CLIENT_URL}/login?error=auth_failed`);
  }
});

function getVehicleModelNameFromZip(zip) {
  for (const entry of zip.getEntries()) {
    if (entry.isDirectory) continue;

    const fileName = path.basename(entry.entryName).toLowerCase();

    if (fileName === 'vehicles.meta') {
      const content = entry.getData().toString('utf8');
      const match = content.match(/<modelName>\s*([^<]+)\s*<\/modelName>/i);

      if (match?.[1]) {
        return safeName(match[1]);
      }
    }
  }

  return null;
}

app.post('/api/tools/inventory-webp', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Dosya yok.' })

    const inputZip = new AdmZip(req.file.path)
    const outputZip = new AdmZip()

    const entries = inputZip.getEntries()
    let converted = 0

    for (const entry of entries) {
      if (entry.isDirectory) continue

      const ext = path.extname(entry.entryName).toLowerCase()
      const base = path.basename(entry.entryName, ext)

      if (ext === '.png') {
        const webpBuffer = await sharp(entry.getData())
          .webp({ quality: 88 })
          .toBuffer()

        outputZip.addFile(`${safeName(base)}.webp`, webpBuffer)
        converted++
      }
    }

    await fs.remove(req.file.path)

    if (converted === 0) {
      return res.status(400).json({ error: 'ZIP içinde PNG bulunamadı.' })
    }

    const buffer = outputZip.toBuffer()

    const storedFileName = await saveToolZip(buffer, 'inventory_webp.zip')

await db.collection('toolLogs').add({
  type: 'inventory',
  originalName: req.file.originalname,
  outputName: 'inventory_webp.zip',
  storedFileName,
  converted,
  createdById: req.session.user?.discordId || null,
  createdByName: req.session.user?.globalName || req.session.user?.username || 'Bilinmiyor',
  createdAt: admin.firestore.FieldValue.serverTimestamp()
})


    res.setHeader('Content-Type', 'application/zip')
    res.setHeader('Content-Disposition', 'attachment; filename="inventory_webp.zip"')
    return res.send(buffer)
  } catch (err) {
    console.error(err)
    return res.status(500).json({ error: 'Dönüştürme patladı.' })
  }
})

app.get('/api/tools/logs/:type', async (req, res) => {
  try {
    if (!req.session.user) {
      return res.status(401).json({ error: 'Giriş yok.' })
    }

    const type = req.params.type

    if (!['vehicle', 'inventory'].includes(type)) {
      return res.status(400).json({ error: 'Geçersiz kategori.' })
    }

    const snap = await db.collection('toolLogs')
      .where('type', '==', type)
      .limit(50)
      .get()

    const logs = snap.docs.map((doc) => {
      const data = doc.data()
      const date = data.createdAt?.toDate ? data.createdAt.toDate() : new Date()

      return {
        id: doc.id,
        ...data,
        createdAtMs: date.getTime(),
        createdAtText: date.toLocaleString('tr-TR')
      }
    }).sort((a, b) => b.createdAtMs - a.createdAtMs)

    return res.json({ logs })
  } catch (err) {
    console.error(err)
    return res.status(500).json({ error: 'Loglar çekilemedi.' })
  }
})

app.post('/api/tools/translate', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Dosya yok.' })
    }

    const content = await fs.readFile(req.file.path, 'utf8')

    const completion = await openai.chat.completions.create({
      model: 'deepseek/deepseek-chat-v3-0324',
        extra_headers: {
    'HTTP-Referer': 'http://localhost:3001',
    'X-Title': 'KraayLabs'
  },
      messages: [
        {
          role: 'system',
content: `
Sen profesyonel FiveM locale çevirmenisin.

SADECE VE SADECE dosyanın çevrilmiş halini döndür.
Açıklama yazma.
Not yazma.
Markdown yazma.
Kod bloğu açma.
"Please note" gibi cümleler yazma.

Hedef dil: Türkçe.

Kod yapısını ASLA bozma.
Variable isimlerine dokunma.
Exportlara dokunma.
Event isimlerine dokunma.
Function isimlerine dokunma.
Key isimlerine dokunma.
Sadece kullanıcıya görünen string değerlerini Türkçeye çevir.

Eğer emin değilsen stringi olduğu gibi bırak.
`
        },
{
  role: 'user',
  content: `Aşağıdaki dosyayı Türkçeye çevir. Sadece çevrilmiş dosya içeriğini döndür:\n\n${content}`
}
      ]
    })

    let translated = completion.choices[0].message.content || ''

translated = translated
  .replace(/^```[a-zA-Z]*\n?/, '')
  .replace(/```$/, '')
  .trim()

    await fs.remove(req.file.path)

    res.setHeader('Content-Type', 'text/plain')
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="translated_${req.file.originalname}"`
    )

    return res.send(translated)
  } catch (err) {
console.error('TRANSLATE ERROR:', err?.response?.data || err?.message || err)

return res.status(500).json({
  error: err?.response?.data?.error?.message || err?.message || 'Çeviri patladı.'
})
  }
})

function extractItems(text) {
  const items = []
  const blockRegex = /(?:\["([^"]+)"\]|([a-zA-Z0-9_]+))\s*=\s*{([\s\S]*?)},/g
  let match

  while ((match = blockRegex.exec(text))) {
    const name = match[1] || match[2]
    const body = match[3]

    const get = (key, fallback = '') => {
      const r = new RegExp(`${key}\\s*=\\s*['"]([^'"]*)['"]`, 'i')
      return body.match(r)?.[1] || fallback
    }

    const getBool = (key, fallback = false) => {
      const r = new RegExp(`${key}\\s*=\\s*(true|false)`, 'i')
      const v = body.match(r)?.[1]
      return v ? v === 'true' : fallback
    }

    const getNum = (key, fallback = 0) => {
      const r = new RegExp(`${key}\\s*=\\s*(\\d+)`, 'i')
      return Number(body.match(r)?.[1] || fallback)
    }

    items.push({
      name,
      label: get('label', name),
      weight: getNum('weight', 0),
      image: get('image', `${name}.png`),
      unique: getBool('unique', false),
      useable: getBool('useable', false),
      shouldClose: getBool('shouldClose', true),
      description: get('description', '')
    })
  }

  return items
}

app.post('/api/tools/item-convert', async (req, res) => {
  try {
    const { text, target } = req.body
    if (!text) return res.status(400).json({ error: 'Text yok.' })

    const items = extractItems(text)
    if (!items.length) return res.status(400).json({ error: 'Item bulunamadı.' })

    let output = ''

    if (target === 'ox') {
      output = items.map(i => `['${i.name}'] = {
    label = '${i.label}',
    weight = ${i.weight},
    stack = ${!i.unique},
    close = ${i.shouldClose},
    description = '${i.description}',
    client = {
        image = '${i.image}'
    }
},`).join('\n\n')
    } else {
      output = items.map(i => `${i.name} = {
    ['name'] = '${i.name}',
    ['label'] = '${i.label}',
    ['weight'] = ${i.weight},
    ['type'] = 'item',
    ['image'] = '${i.image}',
    ['unique'] = ${i.unique},
    ['useable'] = ${i.useable},
    ['shouldClose'] = ${i.shouldClose},
    ['combinable'] = nil,
    ['description'] = '${i.description}'
},`).join('\n\n')
    }

    return res.json({ output })
  } catch (err) {
    console.error(err)
    return res.status(500).json({ error: 'Item dönüştürme patladı.' })
  }
})


app.post('/api/tools/vehicle-resource', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Dosya yok.' })
      

const inputZip = new AdmZip(req.file.path)

const rawName = path.basename(req.file.originalname, path.extname(req.file.originalname))
const modelNameFromMeta = getVehicleModelNameFromZip(inputZip)

const spawnCode = modelNameFromMeta || safeName(rawName)
const resourceName = spawnCode
    const outputZip = new AdmZip()

    const fxmanifest = `fx_version 'cerulean'
game 'gta5'

author 'KraayLabs'
description '${resourceName} vehicle resource'
version '1.0.0'

files {
    'data/**/*.meta'
}

data_file 'HANDLING_FILE' 'data/**/handling.meta'
data_file 'VEHICLE_METADATA_FILE' 'data/**/vehicles.meta'
data_file 'CARCOLS_FILE' 'data/**/carcols.meta'
data_file 'VEHICLE_VARIATION_FILE' 'data/**/carvariations.meta'
data_file 'DLCTEXT_FILE' 'data/**/dlctext.meta'
`

    outputZip.addFile(`${resourceName}/fxmanifest.lua`, Buffer.from(fxmanifest))

    let added = 0

    for (const entry of inputZip.getEntries()) {
      if (entry.isDirectory) continue

      const fileName = path.basename(entry.entryName)
      const ext = path.extname(fileName).toLowerCase()

      if (['.meta'].includes(ext)) {
        outputZip.addFile(`${resourceName}/data/${fileName}`, entry.getData())
        added++
      }

      if (['.yft', '.ytd', '.ymt'].includes(ext)) {
        outputZip.addFile(`${resourceName}/stream/${fileName}`, entry.getData())
        added++
      }

      if (fileName.toLowerCase() === 'dlc.rpf') {
        outputZip.addFile(`${resourceName}/_original/dlc.rpf`, entry.getData())
      }
    }

    const readme = `KraayLabs FiveM Vehicle Resource

Resource name:
${resourceName}

Spawn code:
${spawnCode}

Kurulum:
1. Bu klasörü resources içine at.
2. server.cfg içine ekle:
ensure ${resourceName}

Not:
Eğer sadece dlc.rpf yüklendiyse, Node bunu direkt çıkaramaz.
OpenIV / CodeWalker ile dlc.rpf içeriğini çıkarıp tekrar zipleyerek yükle.
`

    outputZip.addFile(`${resourceName}/README.txt`, Buffer.from(readme))

    await fs.remove(req.file.path)

    if (added === 0) {
      return res.status(400).json({
        error: 'Araç dosyası bulunamadı. ZIP içinde .meta, .yft, .ytd olmalı. Sadece dlc.rpf varsa önce OpenIV/CodeWalker ile çıkarman lazım.'
      })
    }

const buffer = outputZip.toBuffer()

const storedFileName = await saveToolZip(buffer, `${resourceName}.zip`)

await db.collection('toolLogs').add({
  type: 'vehicle',
  originalName: req.file.originalname,
  outputName: `${resourceName}.zip`,
  storedFileName,
  spawnCode,
  resourceName,
  createdById: req.session.user?.discordId || null,
  createdByName: req.session.user?.globalName || req.session.user?.username || 'Bilinmiyor',
  createdAt: admin.firestore.FieldValue.serverTimestamp()
})


res.setHeader('Content-Type', 'application/zip')
    res.setHeader('Content-Disposition', `attachment; filename="${resourceName}.zip"`)
    return res.send(buffer)
  } catch (err) {
    console.error(err)
    return res.status(500).json({ error: 'Araç resource hazırlama patladı.' })
  }
})


app.get('/api/me', requireAuth, async (req, res) => {
  const ref = db.collection('kraaylabsUsers').doc(req.session.user.discordId);
  const snap = await ref.get();
  const data = snap.data() || {};
  res.json({ ok: true, user: { ...req.session.user, welcomeSeen: data.welcomeSeen === true } });
});

app.post('/api/welcome-seen', requireAuth, async (req, res) => {
  await db.collection('kraaylabsUsers').doc(req.session.user.discordId).set({
    welcomeSeen: true,
    welcomeSeenAt: admin.firestore.FieldValue.serverTimestamp()
  }, { merge: true });
  req.session.user.firstLogin = false;
  res.json({ ok: true });
});

app.post('/api/logout', (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

app.listen(PORT, () => console.log(`KraayLabs server aktif: http://localhost:${PORT}`));

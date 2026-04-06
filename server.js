const express = require('express');
const cors = require('cors');
const { GoogleAuth } = require('google-auth-library');
const fs = require('fs');
const cloudinary = require('cloudinary').v2;

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET
});

const app = express();
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use('/public_outfits', express.static('./public_outfits'));

let auth;
let PROJECT_ID = '';

// Kredileri Ortam Değişkeninden VEYA dosyadan okuma stratejisi (Render + GitHub için en güvenlisi)
try {
  let credsParsed = null;
  
  if (process.env.GOOGLE_CREDENTIALS) {
    credsParsed = JSON.parse(process.env.GOOGLE_CREDENTIALS);
  } else if (fs.existsSync('../google-credentials.json')) {
    credsParsed = JSON.parse(fs.readFileSync('../google-credentials.json', 'utf8'));
  } else if (fs.existsSync('./google-credentials.json')) {
    credsParsed = JSON.parse(fs.readFileSync('./google-credentials.json', 'utf8'));
  }

  if (credsParsed) {
    PROJECT_ID = credsParsed.project_id;
    auth = new GoogleAuth({
      credentials: {
        client_email: credsParsed.client_email,
        private_key: credsParsed.private_key,
      },
      projectId: credsParsed.project_id,
      scopes: ['https://www.googleapis.com/auth/cloud-platform']
    });
  } else {
    console.warn("DIKKAT: Google Credentials bulunamadı! Lütfen Render'a GOOGLE_CREDENTIALS ekleyin.");
  }
} catch (e) {
  console.error("Google bilgileri okunurken hata oluştu:", e);
}

const LOCATION = 'us-central1';

app.post('/api/tryon', async (req, res) => {
  try {
    const { avatarBase64, garmentBase64, category } = req.body;
    
    if (!auth) {
      return res.status(400).json({ error: "Google API Credential ayarları bulunamadı. Lütfen GOOGLE_CREDENTIALS ortam değişkenini kontrol edin." });
    }

    const client = await auth.getClient();
    const tokenResponse = await client.getAccessToken();
    const accessToken = tokenResponse.token;

    const url = `https://${LOCATION}-aiplatform.googleapis.com/v1/projects/${PROJECT_ID}/locations/${LOCATION}/publishers/google/models/virtual-try-on-001:predict`;

    // Vertex AI Payload
    const payload = {
      instances: [
        {
          personImage: {
            image: { bytesBase64Encoded: avatarBase64 }
          },
          productImages: [
            {
              image: { bytesBase64Encoded: garmentBase64 }
            }
          ]
        }
      ],
      parameters: {
        sampleCount: 1
      }
    };

    console.log("-> Google Vertex AI'a İstek Gönderiliyor...");

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });

    const data = await response.json();

    if (!response.ok) {
        console.error("Google API Hatası:", JSON.stringify(data, null, 2));
        return res.status(500).json({ error: "Google Vertex Hatası.", details: data });
    }

    // Google Vertex Dönen Resim Base64
    const generatedImageBase64 = data.predictions[0].bytesBase64Encoded;
    const finalDataUrl = `data:image/jpeg;base64,${generatedImageBase64}`;

    res.json({ success: true, image_url: finalDataUrl });

  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

// Cloudinary Resim Yükleme (Render App Üzerinden)
app.post('/api/upload-social', async (req, res) => {
  try {
    const { base64Data, userId } = req.body;
    
    // Yükleme işlemine başla
    const uploadResponse = await cloudinary.uploader.upload(`data:image/jpeg;base64,${base64Data}`, {
      folder: 'miroir_public_outfits',
      public_id: `${userId}_${Date.now()}`
    });
    
    res.json({ success: true, url: uploadResponse.secure_url });
  } catch (err) {
    console.error("Cloudinary Yükleme Hatası:", err);
    res.status(500).json({ error: err.message || "Cloudinary Hatası" });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`✅ Google Vertex AI Köprü Sunucusu çalışıyor: http://localhost:${PORT}`);
  console.log('Bekleniyor...');
});

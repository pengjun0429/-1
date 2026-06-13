const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

let Jimp = null;
let Tesseract = null;

async function ensureDeps() {
  if (!Jimp) Jimp = (await import('jimp')).default;
  if (!Tesseract) Tesseract = await import('tesseract.js');
}

const TMP_DIR = path.join(os.tmpdir(), 'delta-vision');

function ensureTmp() {
  if (!fs.existsSync(TMP_DIR)) fs.mkdirSync(TMP_DIR, { recursive: true });
}

function captureScreen() {
  ensureTmp();
  const outPath = path.join(TMP_DIR, `screen_${Date.now()}.png`);
  const psScript = `
    Add-Type -AssemblyName System.Drawing
    Add-Type -AssemblyName System.Windows.Forms
    $screen = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    $bmp = New-Object System.Drawing.Bitmap $screen.Width, $screen.Height
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CopyFromScreen($screen.X, $screen.Y, 0, 0, $screen.Size)
    $bmp.Save('${outPath.replace(/'/g, "''")}', [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose(); $bmp.Dispose()
    Write-Output ($screen.Width.ToString() + 'x' + $screen.Height.ToString())
  `;
  const result = execSync(`powershell -NoProfile -Command "${psScript.replace(/"/g, '\\"')}"`, {
    timeout: 15000, encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe']
  }).trim();
  const [w, h] = result.split('x').map(Number);
  return { path: outPath, width: w, height: h };
}

async function captureImage() {
  await ensureDeps();
  const cap = captureScreen();
  const image = await Jimp.read(cap.path);
  return { image, width: cap.width, height: cap.height, path: cap.path };
}

async function ocrRegion(image, x, y, w, h) {
  await ensureDeps();
  const cropped = image.clone().crop(x, y, w, h);
  const cropPath = path.join(TMP_DIR, `ocr_${Date.now()}.png`);
  await cropped.writeAsync(cropPath);
  const { data } = await Tesseract.recognize(cropPath, 'chi_sim+eng', {
    logger: () => {},
  });
  try { fs.unlinkSync(cropPath); } catch(e) {}
  return data.text.trim();
}

async function findTextOnScreen(text, region = null) {
  const img = await captureImage();
  const searchW = region ? region.w : img.width;
  const searchH = region ? region.h : img.height;
  const searchX = region ? region.x : 0;
  const searchY = region ? region.y : 0;

  const ocrResult = await ocrRegion(img.image, searchX, searchY, searchW, searchH);
  const lines = ocrResult.split('\n').map(l => l.trim()).filter(l => l);

  for (const line of lines) {
    if (line.includes(text)) {
      return { found: true, text: line };
    }
  }
  return { found: false, text: ocrResult };
}

async function findTextPosition(text, region = null, options = {}) {
  await ensureDeps();
  const img = await captureImage();
  const searchX = region ? region.x : 0;
  const searchY = region ? region.y : 0;
  const searchW = region ? region.w : img.width;
  const searchH = region ? region.h : img.height;

  const cropped = img.image.clone().crop(searchX, searchY, searchW, searchH);
  const cropPath = path.join(TMP_DIR, `ocr_pos_${Date.now()}.png`);
  await cropped.writeAsync(cropPath);

  const { data } = await Tesseract.recognize(cropPath, 'chi_sim+eng', {
    logger: () => {},
  });
  try { fs.unlinkSync(cropPath); } catch(e) {}

  for (const word of data.words || []) {
    if (word.text && word.text.includes(text)) {
      const cx = searchX + word.bbox.x0 + Math.floor((word.bbox.x1 - word.bbox.x0) / 2);
      const cy = searchY + word.bbox.y0 + Math.floor((word.bbox.y1 - word.bbox.y0) / 2);
      return { found: true, x: cx, y: cy, width: word.bbox.x1 - word.bbox.x0, height: word.bbox.y1 - word.bbox.y0 };
    }
  }

  if (options.fuzzy) {
    const threshold = options.threshold || 0.3;
    const parts = text.split('');
    for (const word of data.words || []) {
      if (!word.text) continue;
      let matches = 0;
      for (const ch of parts) {
        if (word.text.includes(ch)) matches++;
      }
      if (matches / parts.length >= threshold) {
        const cx = searchX + word.bbox.x0 + Math.floor((word.bbox.x1 - word.bbox.x0) / 2);
        const cy = searchY + word.bbox.y0 + Math.floor((word.bbox.y1 - word.bbox.y0) / 2);
        return { found: true, x: cx, y: cy, fuzzy: true, score: matches / parts.length };
      }
    }
  }

  return { found: false, text: data.text };
}

async function findAllText(region = null) {
  await ensureDeps();
  const img = await captureImage();
  const searchX = region ? region.x : 0;
  const searchY = region ? region.y : 0;
  const searchW = region ? region.w : img.width;
  const searchH = region ? region.h : img.height;

  const cropped = img.image.clone().crop(searchX, searchY, searchW, searchH);
  const cropPath = path.join(TMP_DIR, `ocr_all_${Date.now()}.png`);
  await cropped.writeAsync(cropPath);

  const { data } = await Tesseract.recognize(cropPath, 'chi_sim+eng', {
    logger: () => {},
  });
  try { fs.unlinkSync(cropPath); } catch(e) {}

  const results = [];
  for (const word of data.words || []) {
    if (word.text && word.text.trim()) {
      const cx = searchX + word.bbox.x0 + Math.floor((word.bbox.x1 - word.bbox.x0) / 2);
      const cy = searchY + word.bbox.y0 + Math.floor((word.bbox.y1 - word.bbox.y0) / 2);
      results.push({ text: word.text.trim(), x: cx, y: cy, confidence: word.confidence });
    }
  }
  return results;
}

async function matchTemplate(smallPath, region = null, threshold = 0.8) {
  await ensureDeps();
  const img = await captureImage();
  const template = await Jimp.read(smallPath);
  const searchX = region ? region.x : 0;
  const searchY = region ? region.y : 0;
  const searchW = region ? region.w : img.width;
  const searchH = region ? region.h : img.height;

  const tW = template.bitmap.width;
  const tH = template.bitmap.height;

  for (let y = searchY; y <= searchY + searchH - tH; y += 3) {
    for (let x = searchX; x <= searchX + searchW - tW; x += 3) {
      let match = 0;
      let total = tW * tH;
      for (let ty = 0; ty < tH && match / total > threshold - 0.3; ty++) {
        for (let tx = 0; tx < tW; tx++) {
          const imgColor = Jimp.intToRGBA(img.image.getPixelColor(x + tx, y + ty));
          const tmplColor = Jimp.intToRGBA(template.getPixelColor(tx, ty));
          const diff = Math.abs(imgColor.r - tmplColor.r) + Math.abs(imgColor.g - tmplColor.g) + Math.abs(imgColor.b - tmplColor.b);
          if (diff < 120) match++;
        }
      }
      const score = match / total;
      if (score >= threshold) {
        const cx = x + Math.floor(tW / 2);
        const cy = y + Math.floor(tH / 2);
        return { found: true, x: cx, y: cy, score };
      }
    }
  }
  return { found: false, score: 0 };
}

function cleanup() {
  try {
    const files = fs.readdirSync(TMP_DIR);
    for (const f of files) {
      try { fs.unlinkSync(path.join(TMP_DIR, f)); } catch(e) {}
    }
  } catch(e) {}
}

module.exports = {
  captureScreen, captureImage, ocrRegion,
  findTextOnScreen, findTextPosition, findAllText, matchTemplate, cleanup,
};

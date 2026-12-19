'use strict';

const fs = require('node:fs');
const path = require('node:path');

// I fill the brand into every page the moment it is sent, so the pages stay plain files with markers such as
// __BRAND__ and the words come from the .env file (BRAND_NAME and friends, see config/Brand.js). Page scripts cannot
// have inline code, so I also add one <meta name="app-brand"> tag that Common.js reads for text it writes itself.
function Escape(value) {
  return String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function ApplyBrandTokens(html, brand) {
  const meta = '<meta name="app-brand" content="' + Escape(brand.name) + '" data-lower="' + Escape(brand.lowerName) + '" data-product="' + Escape(brand.product)
    + '" data-careers="' + Escape(brand.careers) + '" data-marker="' + Escape(brand.requestMarker) + '">';
  return html
    .replace(/__BRAND_FULL__/g, Escape(brand.fullName))
    .replace(/__BRAND_CAREERS_FULL__/g, Escape(brand.careersName))
    .replace(/__BRAND_LOWER__/g, Escape(brand.lowerName))
    .replace(/__BRAND__/g, Escape(brand.name))
    .replace(/__PRODUCT__/g, Escape(brand.product))
    .replace(/__CAREERS__/g, Escape(brand.careers))
    .replace('</head>', meta + '</head>');
}

// I replace res.sendFile for files inside the views folder, so every route (and the no-access guard) is branded without
// each one having to remember. Files are re-read only when they change on disk.
function CreateBrandedViews(viewsDirectory, brand) {
  const cache = new Map();
  function Render(filePath) {
    const modified = fs.statSync(filePath).mtimeMs;
    const hit = cache.get(filePath);
    if (hit && hit.modified === modified) return hit.html;
    const html = ApplyBrandTokens(fs.readFileSync(filePath, 'utf8'), brand);
    cache.set(filePath, { modified, html });
    return html;
  }
  return function BrandedViews(req, res, next) {
    const original = res.sendFile.bind(res);
    res.sendFile = function SendBrandedFile(filePath, ...rest) {
      const resolved = path.resolve(String(filePath));
      if (resolved.startsWith(viewsDirectory + path.sep) && resolved.endsWith('.html')) {
        try {
          return res.type('html').send(Render(resolved));
        } catch (error) {
          return original(filePath, ...rest);
        }
      }
      return original(filePath, ...rest);
    };
    next();
  };
}

module.exports = { CreateBrandedViews, ApplyBrandTokens };

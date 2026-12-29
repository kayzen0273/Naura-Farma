// Membuat lib/catalog.json dari daftar produk tetap di index.html (P dan DIABETES).
// Dipakai server untuk memeriksa harga pesanan. Jalankan ulang setiap kali daftar produk tetap berubah:
//   node scripts/build-catalog.js
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

const katalog = {};
const tambah = (nama, harga, sumber) => {
  if (nama in katalog && katalog[nama] !== harga) {
    throw new Error(`Nama produk sama dengan harga berbeda: "${nama}" (${katalog[nama]} vs ${harga}, ${sumber})`);
  }
  katalog[nama] = harga;
};

// Baris P: /*0*/['Nama',48500,...]
for (const m of html.matchAll(/\/\*\d+\*\/\['([^']*)',(\d+),/g)) tambah(m[1], Number(m[2]), 'P');

// Daftar DIABETES: ['Nama',17000,'#warna',...]
const blokDiabetes = html.match(/const DIABETES=\[([\s\S]*?)\];/);
if (!blokDiabetes) throw new Error('DIABETES tidak ditemukan');
for (const m of blokDiabetes[1].matchAll(/\['([^']*)',(\d+),/g)) tambah(m[1], Number(m[2]), 'DIABETES');

fs.writeFileSync(path.join(root, 'lib', 'catalog.json'), JSON.stringify(katalog, null, 1) + '\n');
console.log(`lib/catalog.json: ${Object.keys(katalog).length} produk`);

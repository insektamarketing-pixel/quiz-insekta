# Kuis Interaktif Live (Kahoot! & Quizizz Inspired)

Aplikasi kuis pilihan ganda real-time dengan dua peran utama (**Host** dan **Peserta**) menggunakan **Node.js, Express, dan Socket.io**. Data kuis tersimpan secara otomatis di `data/quizzes.json` sehingga tidak perlu memasang database eksternal.

## Fitur Utama
- **Host**: Buat/edit/hapus kuis, maksimal 4 pilihan jawaban (A–D), atur durasi per soal (10, 15, 20, 30, 60 detik), buat room dengan kode PIN 6 digit unik, pantau daftar peserta & progres jawaban secara live, kontrol perpindahan soal, serta lihat podium juara 1–3, leaderboard lengkap, dan kunci jawaban.
- **Peserta**: Masuk tanpa akun menggunakan PIN room & nama, tombol pilihan jawaban besar dan responsif, hitung mundur real-time, animasi umpan balik benar/salah, dan tampilan skor serta peringkat akhir.
- **Keamanan & Penilaian Server-Side**: Skor (maksimal 1.000 poin per soal: 500 poin dasar + hingga 500 bonus kecepatan) dihitung di server menggunakan timestamp server. Kunci jawaban **tidak dikirim** ke peserta sebelum kuis selesai, jawaban yang sudah terkirim tidak dapat diubah, dan hanya host (dengan `hostToken` rahasia) yang bisa mengendalikan sesi.

## Cara Menjalankan (Multi-Perangkat / Wi-Fi Sama)

1. Pastikan **Node.js** versi 18 ke atas sudah terpasang (`node -v`).
2. Buka terminal di folder proyek ini, lalu pasang dependensi:
   ```bash
   npm install
   ```
3. Jalankan server:
   ```bash
   npm start
   ```
4. Terminal akan menampilkan dua alamat, misalnya:
   - **Host (Laptop/PC)**: `http://localhost:3000`
   - **Peserta (HP/Tablet di Wi-Fi yang sama)**: `http://192.168.x.x:3000`
5. Di perangkat Host, klik **Buat / Kelola Kuis** atau **Pilih Kuis → Mainkan** untuk mendapatkan kode PIN 6 digit.
6. Bagikan kode PIN tersebut kepada Peserta agar mereka bergabung lewat browser masing-masing.

## Struktur Proyek
```
kuis-interaktif-live/
├── package.json
├── server.js          # Server Express + Socket.io + REST API CRUD kuis
├── data/
│   └── quizzes.json   # Penyimpanan kuis otomatis (termasuk 1 kuis contoh)
└── public/
    └── index.html     # Antarmuka responsif Host & Peserta
```

## Deploy Online (Opsional)
Untuk diakses peserta dari jaringan internet berbeda (di luar Wi-Fi lokal), unggah folder ini ke layanan hosting Node.js yang mendukung WebSocket seperti **Render**, **Railway**, atau **Fly.io** dengan perintah start `npm start`.

# Kodingin — Implementation Plan

**Personal AI Coding Assistant** · VS Code Extension + Gemini API

> Arsitektur yang dilanjutkan: extension VS Code berkomunikasi langsung dengan Gemini API. Backend FastAPI tetap ada sebagai layanan terpisah dan tidak menjadi perantara extension saat ini. Status diperbarui per 7 Desember 2026.

---

## 1. Konsep utama

Kodingin adalah asisten belajar programming berbasis AI yang membantumu memahami konsep, logika, dan struktur kode melalui pembelajaran interaktif. Tagline: **Pahami Kodenya, Kuasai Logikanya.**

### Empat fitur utama

**01. Explain Selected Code** *(Mentor)*
Menjelaskan potongan kode yang dipilih pengguna.
- Tujuan dan fungsi kode
- Penjelasan alur eksekusi
- Penjelasan variabel dan fungsi
- Hubungan dengan konsep pemrograman
- Contoh sederhana jika diperlukan

**02. Analyze My Logic** *(Reviewer)*
Menganalisis logika dan pendekatan yang digunakan dalam kode.
- Mengidentifikasi alur logika
- Mencari kelemahan penalaran
- Menguji kemungkinan edge cases
- Menilai efisiensi algoritma
- Memberikan rekomendasi perbaikan beserta alasannya

**03. Create Practice Exercise** *(Coach)*
Membuat latihan berdasarkan kode atau konsep yang sedang dipelajari.
- Mengidentifikasi topik dari kode
- Menghasilkan latihan yang relevan
- Menentukan tingkat kesulitan
- Memberikan petunjuk bertahap
- Mengevaluasi jawaban pengguna

**04. Ask Mentor** *(General AI)*
Chat interaktif untuk berdiskusi tentang pemrograman.
- Bertanya tentang konsep
- Membahas error
- Meminta arahan implementasi
- Berdiskusi tentang arsitektur
- Memiliki konteks percakapan

---

## 2. Arsitektur sistem

Kodingin menggunakan satu Gemini API melalui empat workflow dan prompt yang berbeda. Extension adalah aplikasi utama dan menangani UI, validasi input, konteks percakapan, serta penyimpanan lokal. Permintaan AI dikirim langsung dari extension ke Google Gemini; tidak melewati backend Kodingin.

```
VS Code
  Beranda · Tanya Mentor · Editor · Command Palette
        ↓
VS Code Extension (TypeScript)
  Commands · Webview providers · validasi dan penyusunan konteks
        ↓ HTTPS langsung
Google Gemini API
  generateContent · streamGenerateContent
```

Penyimpanan di extension:

- API key berada di VS Code `SecretStorage`.
- Sesi yang belum diolah, catatan belajar, dan ringkasan konteks proyek berada di `workspaceState`.
- Isi file lampiran dikirim ke Gemini hanya setelah konfirmasi dan tidak disimpan di riwayat.

Backend FastAPI dan SQLite merupakan layanan terpisah yang masih tersedia untuk endpoint dan eksperimen backend. Extension saat ini tidak memanggilnya, sehingga backend tidak wajib dijalankan untuk menggunakan fitur extension. Jangan menganggap data extension otomatis tersimpan di SQLite.

---

## 3. Alur kerja setiap fitur

### A. Explain Selected Code
```
User selects code → Right-click → Explain Selected Code
  → Extension captures and validates code + language
  → Extension sends a structured prompt directly to Gemini
  → Extension validates the response and displays the explanation + quiz
```
Hasil yang diharapkan: ringkasan fungsi kode, penjelasan tiap bagian, alur kerja program, konsep yang digunakan, contoh penerapan.

### B. Analyze My Logic
```
User selects code → Analyze My Logic
  → Extension sends the selected code directly to Gemini
  → Extension validates and displays the analysis report
```

| Aspek | Hasil |
|---|---|
| Logic Flow | Penjelasan alur |
| Correctness | Potensi kesalahan |
| Edge Cases | Kasus yang belum ditangani |
| Efficiency | Kompleksitas jika dapat ditentukan |
| Suggestions | Saran perbaikan |

### C. Create Practice Exercise
```
Selected Code / Current Topic → Identify Programming Concept
  → Extension asks Gemini to generate an exercise
  → User solves exercise → Extension asks Gemini to evaluate the answer
```
Latihan harus mengikuti konsep yang sedang dipelajari, bukan sekadar menghasilkan soal acak.

### D. Ask Mentor
```
User opens Tanya Mentor → User sends a question
  → Extension loads recent turns and selected project context
  → Extension streams Gemini response directly into the chat webview
  → Completed turns are saved in VS Code workspaceState
```
Fitur ini menjadi tempat diskusi bebas dengan konteks pemrograman.

---

## 4. Integrasi AI dan layanan backend terpisah

### Jalur yang dipakai extension

`src/services/api.ts` memvalidasi input, menyusun prompt dan konteks untuk fitur. `src/services/gemini.ts` mengirim permintaan HTTPS langsung ke Google Gemini menggunakan API key dari `SecretStorage`.

| Jenis permintaan | Cara kerja |
|---|---|
| Explain, analyze, latihan, evaluasi | Gemini `generateContent`; respons terstruktur divalidasi sebelum ditampilkan |
| Tanya Mentor | Gemini `streamGenerateContent` (SSE); teks ditampilkan saat diterima |
| Validasi API key | Permintaan singkat ke Gemini sebelum key disimpan |

Format dan validasi respons untuk setiap workflow dikelola di extension. Error API ditampilkan ke pengguna; respons kosong atau dengan bentuk yang tidak sesuai tidak diperlakukan sebagai jawaban sukses.

### Backend yang terpisah

FastAPI tetap menyediakan endpoint explain, analyze, exercises, mentor, learning, dan health serta menggunakan Gemini wrapper dan SQLite. Namun, itu bukan API gateway bagi extension saat ini. Arsitektur utama dilanjutkan tanpa memindahkan pemanggilan Gemini atau penyimpanan sesi extension ke backend.

## 5. Struktur folder project

```
CodeMentor/
├── backend/
│   ├── app/                (FastAPI, routes, prompts, services, SQLite)
│   └── requirements*.txt
│
├── vscode-extension/
│   ├── src/
│   │   ├── extension.ts    (activation and VS Code registrations)
│   │   ├── commands/       (feature entry points)
│   │   ├── providers/      (sidebar and result webviews)
│   │   └── services/       (Gemini, API key, project context)
│   ├── test/               (extension regression tests)
│   └── package.json        (compile, test, package)
│
├── IMPLEMENTATION_PLAN.md
└── README.md
```

---

## 6. Tahapan implementasi

### Phase 1 — Backend Foundation ✅ *Selesai*
- Setup Python dan FastAPI
- Integrasi Gemini API
- Konfigurasi `.env`
- Membuat API health check
- Membuat AI Orchestrator dasar
- **Output:** Backend dapat menerima request dan menghasilkan respons Gemini.

### Phase 2 — VS Code Extension Foundation ✅ *Selesai*
- Setup TypeScript extension
- Membuat empat command
- Membuat context menu
- Menghubungkan extension langsung dengan Gemini API
- Menampilkan respons di VS Code
- **Output:** Empat fitur dapat dipanggil dari VS Code.

### Phase 3 — AI Core Features ✅ *Selesai — divalidasi dengan API key asli*
- Implementasi Explain Selected Code
- Implementasi Analyze My Logic
- Implementasi Create Practice Exercise
- Implementasi Ask Mentor
- Membuat prompt dan output terstruktur
- **Output:** Semua fitur AI berfungsi.

### Phase 4 — Learning Management 🟡 *Sebagian*
- Sesi chat lengkap diolah menjadi catatan belajar AI setelah persetujuan pengguna; sumber hanya dihapus setelah catatan berhasil disimpan.
- Catatan belajar disimpan di VS Code `workspaceState` dan dapat dicari, diedit, dipin, serta dihapus.
- Sesi yang tertinggal saat restart masuk antrean; sesi gagal atau belum lengkap tetap dipertahankan.
- Ringkasan konteks proyek disimpan per workspace.
- Backend memiliki model dan endpoint untuk latihan serta progres, tetapi extension belum menggunakan backend tersebut.
- Pengukuran penguasaan berdasarkan hasil kuis/latihan dan tampilan progres belajar masih perlu dikerjakan.
- **Output berikutnya:** pengguna dapat meninjau latihan dan progres belajar tanpa mengubah jalur utama extension ke Gemini.

### Phase 5 — Refinement 🟡 *Sebagian — hardening utama sudah ditambahkan*
- Error handling
- Loading indicator
- Context management
- Optimasi penggunaan token
- Pengujian berbagai bahasa pemrograman
- **Output:** MVP stabil untuk penggunaan sehari-hari.

---

## 7. Teknologi final

| Bagian | Teknologi |
|---|---|
| Aplikasi utama | VS Code Extension, TypeScript |
| Extension SDK | VS Code Extension API |
| AI Provider | Google Gemini REST API |
| Komunikasi extension–AI | HTTPS `generateContent` dan SSE `streamGenerateContent` |
| API key extension | VS Code `SecretStorage` |
| Penyimpanan extension | VS Code `workspaceState` |
| Backend terpisah | Python, FastAPI, Pydantic |
| Database backend | SQLite melalui SQLAlchemy |

Referensi dokumentasi: Gemini API · VS Code Extension API · FastAPI · SQLite

---

## 8. Status Implementasi (update 7 Desember 2026)

### Sudah selesai & tervalidasi
- Kodingin menjadi jalur utama: empat workflow memanggil Gemini langsung tanpa melewati FastAPI.
- API key extension disimpan di VS Code `SecretStorage`; catatan belajar dan sesi sumber yang belum selesai disimpan di `workspaceState`.
- Tanya Mentor mendukung streaming Gemini; sesi lengkap diubah menjadi catatan setelah persetujuan, sedangkan sesi gagal/tidak lengkap dipertahankan.
- Catatan dapat dicari, diedit, dipin, dan dihapus.
- Tes regresi extension tersedia melalui `npm test`; 13 tes chat dan catatan belajar lulus.
- Workflow CI extension menjalankan `npm test`.
- Paket extension 0.4.27 memakai brand Kodingin dan memuat rollback state jika penyimpanan riwayat gagal.
- Backend FastAPI tetap tersedia secara mandiri dengan endpoint AI, learning, dan health, Gemini wrapper, service, serta model SQLite; backend tidak diperlukan untuk menjalankan extension.

### Pekerjaan lanjutan — Backend terpisah
- [ ] Jangan jadikan backend sebagai dependency extension tanpa keputusan arsitektur baru.
- [ ] Jika backend akan dipakai untuk deployment multi-user, tambahkan autentikasi dan rate limiting.
- [ ] Logging dan pencatatan usage token backend masih dapat dilengkapi.

### Pekerjaan lanjutan — VS Code Extension
- [ ] Tambahkan tes integrasi yang menjalankan extension host VS Code; tes saat ini memakai mock dan belum menguji UI end-to-end.
- [ ] Perbaiki batas konteks chat yang saat ini mengambil 10 turn terakhir secara tetap agar lebih hemat token.
- [ ] Hubungkan penyimpanan latihan dan progres belajar ke UI extension bila fitur tersebut akan dilanjutkan.
- [ ] Pertimbangkan pengaturan extension untuk model atau preferensi AI setelah kebutuhan pengguna jelas.

### Masih belum ada — Phase 5 / lintas keduanya
- [ ] Testing di berbagai bahasa pemrograman belum dilakukan dengan kode nyata (Python/JS/C++/dll)

### Urutan yang disarankan selanjutnya
1. Pertahankan jalur extension langsung ke Gemini dan uji empat workflow di VS Code dengan API key pengguna.
2. Bangun tes integrasi extension host untuk melengkapi tes regresi berbasis mock.
3. Tingkatkan pengelolaan batas token untuk prompt dan riwayat chat.
4. Lanjutkan penyimpanan latihan/progres di extension hanya bila dibutuhkan; backend tetap layanan terpisah.

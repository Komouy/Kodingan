# Changelog

## 0.4.29

- Menambahkan validasi format API key Gemini secara langsung (cek spasi, panjang minimal, dan awalan `AQ...`) dengan pesan yang jelas.
- Menambahkan alur redirect otomatis ke Google AI Studio saat fitur dijalankan tanpa API key, serta panel panduan langkah demi langkah (**Kodingin: Panduan Ambil API Key Gemini**).
- Memperbarui bagian **Koneksi AI** di panel Beranda dengan alur 4 langkah gratis dan tombol aksi langsung.

## 0.4.28

- Meningkatkan UI composer chat Tanya Mentor: area input teks auto-resize, chip lampiran dengan ikon dan ukuran file, penghitung lampiran (`n/3`), serta tombol kirim dengan state responsif.
- Menambahkan dukungan mode Hybrid AI (memakai API key Gemini pribadi jika tersedia, atau fallback ke server backend Kodingin melalui pengaturan `codementor.backendUrl`).
- Menampilkan status koneksi AI aktif (pribadi, server bawaan, atau belum terhubung) di panel Beranda.

## 0.4.27

- Mengganti identitas extension menjadi Kodingin dengan positioning asisten belajar programming berbasis AI.
- Memperbarui nama Marketplace extension agar tidak memakai slug `codementor` yang sudah tersedia.

## 0.4.26

- Memulihkan state chat di memori jika penyimpanan gagal saat pin, memilih, atau menghapus percakapan.

## 0.4.25

- Mengolah sesi chat lengkap yang selesai atau tertinggal saat restart menjadi catatan belajar AI setelah persetujuan pengguna.
- Menghapus percakapan sumber hanya setelah catatan berhasil disimpan; sesi gagal atau belum lengkap tetap dipertahankan.
- Menambahkan tampilan catatan dengan fitur cari, edit, pin, dan hapus.

## 0.4.24

- Menambahkan pencarian riwayat berdasarkan judul dan isi percakapan.
- Menambahkan aksi pin dan hapus dengan konfirmasi; percakapan pin ditampilkan lebih dahulu.

## 0.4.23

- Mengalirkan jawaban chat dari Gemini secara langsung agar teks mulai tampil sebelum respons selesai.
- Mempertahankan teks yang sudah diterima dan menampilkan pesan error terpisah jika stream terputus.

## 0.4.22

- Menambahkan indikator berpikir dengan animasi titik yang lembut dan menghormati preferensi reduced motion.
- Menampilkan teks jawaban Mentor secara bertahap kata demi kata.

## 0.4.21

- Mengurangi tinggi tombol lampiran, kolom pesan, dan tombol kirim agar baris input lebih ringkas.

## 0.4.20

- Memulai sesi chat baru saat extension diaktifkan kembali, tanpa menghapus percakapan sebelumnya.
- Menambahkan tombol ikon untuk chat baru dan pemilih riwayat percakapan.
- Memigrasikan riwayat chat lama ke penyimpanan multi-sesi.

## 0.4.19

- Mengganti teks tombol panel kode menjadi ikon salin dan tanya, dengan tooltip serta label aksesibel.

## 0.4.18

- Memperbaiki Ctrl+V pada chat Mentor dengan membaca clipboard melalui VS Code.
- Mengubah kolom pesan menjadi textarea agar kode multi-baris bisa ditempel; Enter mengirim dan Shift+Enter membuat baris baru.

## 0.4.17

- Mendaftarkan ulang view Tanya Mentor dengan ID baru agar VS Code tidak mewarisi tata letak view lama.
- Membuka chat di tab editor sebagai fallback jika VS Code tidak memuat view sidebar.

## 0.4.16

- Menghapus pemanggilan command fokus view yang tidak terdaftar dan menunggu Tanya Mentor siap setelah sidebar dibuka.

## 0.4.15

- Memvalidasi bentuk jawaban Gemini sebelum ditampilkan, termasuk kuis dan penilaian latihan.
- Menambahkan batas waktu permintaan Gemini serta validasi ukuran kode yang konsisten.
- Memperbaiki penyimpanan riwayat chat saat permintaan gagal dan melaporkan kegagalan simpan API key dengan tepat.
- Memperketat Content Security Policy pada webview Tanya Mentor.

## 0.4.14

- Memperbaiki sintaks JavaScript webview agar pilihan kuis dapat diklik dan menampilkan umpan balik.

## 0.4.13

- Memanggil API show pada WebviewView Tanya Mentor agar tombol Beranda membukanya langsung.
- Menangani dan menampilkan kegagalan saat perintah sidebar dijalankan.

## 0.4.12

- Memastikan view Tanya Mentor terlihat di sidebar dan mengaktifkan extension saat view dibuka.

## 0.4.11

- Memindahkan Tanya Mentor dari tab editor ke view kedua di sidebar Kodingin.
- Mengarahkan perintah Tanya Mentor dan aksi tanya kode ke sidebar.

## 0.4.10

- Menambahkan tombol lampiran file pada input Tanya Mentor.
- Mendukung hingga 3 file teks UTF-8, masing-masing maksimal 64 KB.
- Meminta konfirmasi sebelum isi lampiran dikirim ke Google Gemini.
- Menampilkan nama file pada pesan; isi file tidak disimpan dalam riwayat lokal.

## 0.4.9

- Mengikuti warna latar tema VS Code di chat Mentor, hasil, dan panel kode.
- Menyesuaikan input, kartu, border, dan teks dengan token tema VS Code.

## 0.4.8

- Menggunakan warna latar dan teks tema VS Code di panel Beranda.
- Menyesuaikan kartu dan input agar menyatu dengan tema editor aktif.

## 0.4.7

- Mengikuti warna latar dan teks tema VS Code di panel Beranda Kodingin.
- Mempertahankan aksen lime dan kontrol input yang menyesuaikan tema.

## 0.4.6

- Menyesuaikan tema UI menjadi lime dan putih dengan teks kontras.
- Mengubah logo menjadi dua warna lime-putih dengan latar transparan.

## 0.4.5

- Mengganti aksen UI Kodingin menjadi palet hijau lime dengan kontras untuk tema terang dan gelap.
- Mengubah ikon Activity Bar dan logo extension menjadi lime dengan latar transparan.

## 0.4.4

- Menampilkan tombol Tanya Kodingin pada toolbar editor saat kode dipilih.
- Menambahkan aksi Quick Fix untuk bertanya tentang diagnostic error (garis merah).

## 0.4.3

- Menambahkan kuis pilihan ganda di akhir penjelasan kode.
- Menampilkan petunjuk tanpa kuis saat Kodingin mendeteksi bug yang jelas.

## 0.4.2

- Menambahkan tombol tautan pada input API key untuk membuka Google AI Studio.

## 0.4.1

- Menambahkan animasi kemunculan kalimat pada jawaban dan chat Mentor.
- Menghormati preferensi aksesibilitas reduced motion.

## 0.4.0

- Menambahkan ringkasan konteks proyek dari file yang dipilih manual.
- Meminta konfirmasi sebelum mengirim isi file pilihan ke Gemini.
- Meninjau, mengedit, memperbarui, dan menghapus ringkasan proyek lokal per workspace.
- Menggunakan ringkasan proyek sebagai konteks fitur Kodingin.
- Mengecualikan file rahasia, biner, dan folder dependency/build serta membatasi ukuran masukan.

## 0.3.0

- Menghubungkan extension langsung ke Gemini tanpa server Python terpisah.
- Menambahkan input, validasi, penggantian, dan penghapusan API key Gemini.
- Menyimpan API key di VS Code SecretStorage.
- Menyimpan riwayat chat di penyimpanan lokal VS Code.
- Mengirim potongan kode terpilih dan pesan secara langsung ke Gemini.

## 0.2.0

- Menambahkan panel Kodingin di Activity Bar.
- Menambahkan panduan langkah demi langkah dan indikator seleksi kode.
- Menampilkan logo Kodingin di panel beranda.
- Menambahkan fitur penjelasan kode, analisis logika, latihan, dan chat mentor.
- Menambahkan tombol salin dan tanya pada blok kode di hasil.
- Mengirim potongan kode sebagai konteks Ask Mentor tanpa menyimpannya sebagai pesan chat terpisah.
- Melokalkan antarmuka dan arahan respons AI ke bahasa Indonesia.

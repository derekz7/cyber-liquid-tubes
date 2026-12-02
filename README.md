# Cyber Liquid Tubes

Web game xếp màu nước theo phong cách cyberpunk.

- **Chơi đơn:** 3 độ khó, mở khóa level dần, có bảng xếp hạng theo thời gian của từng level.
- **Chơi cùng bạn:** tạo phòng có mã 6 chữ số, tối đa 8 người. Tất cả đếm ngược và tính giờ đồng bộ theo đồng hồ của server. Ai về đích xong sẽ thấy bảng xếp hạng của ván (bục top 3), cập nhật trực tiếp khi người tiếp theo về đích.

**Stack:** TypeScript · PixiJS 8 (WebGL) · GSAP · Vite · Fastify (REST + WebSocket) · SQLite (`node:sqlite`). Cần Node.js ≥ 24.

## Chạy

```bash
npm install
npm run dev      # http://localhost:5173 (API + WebSocket ở :3000, Vite tự proxy)
npm test
npm run build && npm start   # production: http://localhost:3000
```

## Chống gian lận

Server tự replay toàn bộ nước đi để xác thực và tự đo thời gian. Lời giải sai hoặc nhanh bất thường sẽ bị từ chối.

## Deploy

Dùng Dockerfile có sẵn. Cần nền tảng hỗ trợ WebSocket (Render, Railway, Fly.io hoặc VPS đều được) và gắn volume bền vững cho `/data`:

```bash
docker build -t cyber-liquid-tubes .
docker run -p 3000:3000 -v clt-data:/data cyber-liquid-tubes
```

Trạng thái phòng nằm trong RAM của một tiến trình server, nên chỉ chạy **1 instance**.

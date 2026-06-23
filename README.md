# 网页串口助手

这是一个基于 Web Serial API 的纯前端串口调试工具，可直接部署到 GitHub Pages。

## 使用要求

- 使用 Chrome 或 Edge 桌面浏览器。
- 通过 HTTPS 页面访问，GitHub Pages 默认提供 HTTPS。
- 浏览器会在点击“连接串口”时弹出串口授权窗口，需要手动选择串口设备。
- Web Serial API 不能在普通 HTTP 远程页面中使用；本地调试可使用 `http://localhost` 或 `http://127.0.0.1`。

## 项目结构

```text
.
├── index.html
├── styles.css
├── app.js
├── config.js
└── README.md
```

`index.html` 位于项目根目录，CSS 和 JS 均使用相对路径引用，适合 GitHub Pages 静态部署。

## GitHub Pages 部署步骤

1. 在 GitHub 新建一个仓库，例如 `web-serial-assistant`。
2. 将本项目文件上传到仓库根目录，确保 `index.html` 在根目录。
3. 进入仓库页面，打开 `Settings`。
4. 在左侧选择 `Pages`。
5. 在 `Build and deployment` 中选择：
   - `Source`: `Deploy from a branch`
   - `Branch`: `main`
   - 目录选择 `/root`
6. 点击 `Save`。
7. 等待 GitHub Pages 部署完成后，访问页面给出的 HTTPS 地址。

## 修改站点信息

打开 `config.js`，按需修改：

```js
window.SERIAL_ASSISTANT_CONFIG = {
  productName: "网页串口助手",
  siteUrl: "https://your-domain.example/",
  authorText: "本地版",
  defaultBaudRate: 115200,
  rxMergeDelayMs: 800,
  defaultSendText: "AT\r\n"
};
```

如果设备返回数据较慢，`R0`、`R1` 这类短字符串仍被拆成多行，可适当增大 `rxMergeDelayMs`。

## 常见问题

### 页面提示 Web Serial API 不可用

请检查：

- 是否使用 Chrome 或 Edge 桌面浏览器。
- 页面是否通过 HTTPS 打开。
- 是否在手机浏览器、Firefox、Safari 或微信内置浏览器中打开，这些环境通常不支持 Web Serial API。

### GitHub Pages 可以连接本机串口吗

可以。GitHub Pages 是 HTTPS 页面，满足 Web Serial API 的安全上下文要求。串口授权仍由浏览器控制，网页不能绕过授权直接访问串口。

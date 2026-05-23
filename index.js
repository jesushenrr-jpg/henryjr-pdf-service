'use strict'

const express   = require('express')
const puppeteer = require('puppeteer')

const app  = express()
const PORT = process.env.PORT || 3001

// URL base do frontend (Vercel em produção, localhost em dev)
const FRONTEND_URL = (process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/$/, '')

// Chave opcional para proteger o endpoint (definir no Railway + Vercel)
const PDF_API_KEY = process.env.PDF_API_KEY || ''

// ── Middleware de autenticação ─────────────────────────────────────────────────
function auth(req, res, next) {
  if (!PDF_API_KEY) return next()                    // sem chave = sem proteção (dev)
  const key = req.headers['x-api-key'] || req.query.key
  if (key !== PDF_API_KEY) {
    return res.status(401).json({ error: 'Não autorizado' })
  }
  next()
}

// ── Health check ──────────────────────────────────────────────────────────────
app.get('/health', (_req, res) => res.json({ ok: true, ts: new Date().toISOString() }))

// ── Geração de PDF ────────────────────────────────────────────────────────────
app.get('/pdf/:simuladoId', auth, async (req, res) => {
  const { simuladoId } = req.params

  // Repassa o cookie de sessão do Supabase para o Puppeteer acessar a página
  const cookieHeader = req.headers['cookie'] || ''

  const url = `${FRONTEND_URL}/simulado/${simuladoId}/imprimir?view=1`
  console.log(`[pdf] gerando → ${url}`)

  let browser
  try {
    browser = await puppeteer.launch({
      headless: 'new',
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--font-render-hinting=none',
      ],
    })

    const page = await browser.newPage()

    // Injeta cookies da sessão para que a página autenticada carregue normalmente
    if (cookieHeader) {
      const cookies = cookieHeader.split(';').map(pair => {
        const [name, ...rest] = pair.trim().split('=')
        return { name: name.trim(), value: rest.join('=').trim(), url: FRONTEND_URL }
      })
      await page.setCookie(...cookies)
    }

    await page.goto(url, { waitUntil: 'networkidle0', timeout: 45_000 })

    // Aguarda o conteúdo principal renderizar
    await page.waitForSelector('.area-bloco, .sem-questoes', { timeout: 15_000 }).catch(() => {})

    // Pequena folga para fontes e imagens finalizarem
    await new Promise(r => setTimeout(r, 800))

    await page.emulateMediaType('print')

    const pdf = await page.pdf({
      format:          'A4',
      printBackground: true,
      margin: {
        top:    '14mm',
        right:  '10mm',
        bottom: '12mm',
        left:   '10mm',
      },
      displayHeaderFooter: false,
    })

    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `attachment; filename="simulado-${simuladoId}.pdf"`)
    res.setHeader('Content-Length', pdf.length)
    res.send(pdf)
    console.log(`[pdf] entregue (${pdf.length} bytes) → simulado ${simuladoId}`)

  } catch (err) {
    console.error('[pdf] erro:', err?.message ?? err)
    if (!res.headersSent) {
      res.status(500).json({ error: 'Falha ao gerar PDF', detail: err?.message })
    }
  } finally {
    if (browser) {
      await browser.close().catch(() => {})
    }
  }
})

// ── Start ──────────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`[pdf-service] rodando em http://localhost:${PORT}`)
  console.log(`[pdf-service] FRONTEND_URL = ${FRONTEND_URL}`)
  console.log(`[pdf-service] auth = ${PDF_API_KEY ? 'ativada' : 'desativada (dev)'}`)
})

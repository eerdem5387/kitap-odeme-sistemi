import crypto from 'crypto'
import { prisma } from './prisma'

interface ZiraatPaymentSettings {
  merchantId: string
  storeKey: string
  posUrl: string // API endpoint URL
  apiUrl?: string
  provUsername?: string
  provPassword?: string
  storeType: string
  testMode: boolean
}

interface PaymentRequest {
  amount: number
  orderId: string
  orderNumber?: string
  successUrl: string
  failUrl: string
  /** NestPay server-to-server bildirim URL'i. Banka, cevap gövdesi tam olarak "Approved" olana kadar yeniden dener. */
  callbackUrl?: string
  installments?: string // Taksit sayısı (boş ise tek çekim)
  customerEmail?: string
  customerName?: string
  customerPhone?: string
}

interface PaymentResponse {
  success: boolean
  redirectUrl?: string // Banka formunun post edileceği URL
  formParams?: Record<string, string> // Bankaya post edilecek parametreler
  transactionId?: string
  error?: string
}

export interface BankOrderStatus {
  // PAID: banka onaylamış; NOT_PAID: kayıt var ama onay yok; NOT_FOUND: bankada işlem yok; ERROR: sorgu yapılamadı
  state: 'PAID' | 'NOT_PAID' | 'NOT_FOUND' | 'ERROR'
  amount?: number
  transactionId?: string
  authCode?: string
  transStat?: string
  message?: string
}

class ZiraatPaymentService {
  private settings: ZiraatPaymentSettings | null = null

  /**
   * Veritabanından ayarları çeker ve servisi başlatır.
   */
  async initialize(): Promise<boolean> {
    try {
      // Veritabanında ayarlar 'payment.ziraatClientId' gibi saklanıyor.
      // 'payment' kategorisindeki tüm ayarları çekelim.
      const paymentSettings = await prisma.settings.findMany({
        where: {
          category: 'payment',
          key: {
            startsWith: 'payment.ziraat' // payment.ziraatClientId, payment.ziraatStoreKey vb.
          }
        }
      })

      if (paymentSettings.length === 0) {
        console.warn('Ziraat Bankası ayarları veritabanında bulunamadı')
        return false
      }

      const settings: any = {
        testMode: false,
        storeType: '3d_pay_hosting' // Varsayılan
      }

      // Key Mapping: DB Key -> Internal Settings Key
      paymentSettings.forEach(setting => {
        const dbKey = setting.key // Örn: payment.ziraatClientId
        
        if (dbKey === 'payment.ziraatClientId') settings.merchantId = setting.value
        if (dbKey === 'payment.ziraatStoreKey') settings.storeKey = setting.value
        // 3D Ödeme için kullanılacak URL, API URL DEĞİL!
        // Öncelik: ziraat3dUrl (est3Dgate). Eğer bu yoksa, eski konfig'e uyum için ziraatApiUrl'i fallback olarak kullanıyoruz.
        if (dbKey === 'payment.ziraat3dUrl') settings.posUrl = setting.value
        if (!settings.posUrl && dbKey === 'payment.ziraatApiUrl') settings.posUrl = setting.value
        if (dbKey === 'payment.ziraatApiUrl') settings.apiUrl = setting.value
        if (dbKey === 'payment.ziraatProvUsername') settings.provUsername = setting.value
        if (dbKey === 'payment.ziraatProvPassword') settings.provPassword = setting.value
        if (dbKey === 'payment.ziraatStoreType') settings.storeType = setting.value
        if (dbKey === 'payment.ziraatTestMode') settings.testMode = setting.value === 'true'
        
        // Eski formata göre de kontrol (payment.ziraat.merchantId gibi)
        if (dbKey.split('.').length === 3) {
            const subKey = dbKey.split('.')[2]
            if (subKey === 'merchantId') settings.merchantId = setting.value
            if (subKey === 'storeKey') settings.storeKey = setting.value
            if (subKey === 'posUrl') settings.posUrl = setting.value
            if (subKey === 'storeType') settings.storeType = setting.value
            if (subKey === 'testMode') settings.testMode = setting.value === 'true'
        }
      })

      // Gerekli alan kontrolü
      if (!settings.merchantId || !settings.storeKey || !settings.posUrl) {
        console.warn('Ziraat Bankası kritik ayarları eksik:', {
            hasMerchantId: !!settings.merchantId,
            hasStoreKey: !!settings.storeKey,
            hasPosUrl: !!settings.posUrl
        })
        return false
      }

      this.settings = {
        merchantId: settings.merchantId,
        storeKey: settings.storeKey,
        posUrl: settings.posUrl,
        apiUrl: settings.apiUrl,
        provUsername: settings.provUsername,
        provPassword: settings.provPassword,
        storeType: settings.storeType,
        testMode: settings.testMode
      }

      return true
    } catch (error) {
      console.error('Ziraat servisi başlatılamadı:', error)
      return false
    }
  }

  /**
   * Ziraat v3 (3D Pay Hosting) hash oluşturma algoritması.
   * 1. Parametre anahtarlarını case-insensitive sırala.
   * 2. Değerlerdeki | ve \ karakterlerini escape et.
   * 3. Değerleri | ile birleştir.
   * 4. Sona escape edilmiş storeKey ekle.
   * 5. SHA512 hash al ve Base64'e çevir.
   */
  private createHash(params: Record<string, string>): string {
    if (!this.settings) throw new Error('Servis başlatılmadı')

    // Hash ve encoding parametrelerini hariç tut
    const keys = Object.keys(params).filter(k => {
        const lk = k.toLowerCase()
        return lk !== 'hash' && lk !== 'encoding'
    }).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase(), 'en'))

    // Değerleri escape et ve birleştir
    const escapedJoin = keys.map(k => {
        const v = String(params[k] ?? '')
        return v.replace(/\\/g, '\\\\').replace(/\|/g, '\\|')
    }).join('|') + '|' + this.settings.storeKey.replace(/\\/g, '\\\\').replace(/\|/g, '\\|')

    // SHA512 -> Base64
    const sha512hex = crypto.createHash('sha512').update(escapedJoin, 'utf8').digest('hex')
    return Buffer.from(sha512hex, 'hex').toString('base64')
  }

  /**
   * Ödeme isteği oluşturur ve bankaya gönderilecek form verilerini hazırlar.
   */
  async createPaymentRequest(data: PaymentRequest): Promise<PaymentResponse> {
    if (!this.settings) {
        const init = await this.initialize()
        if (!init) return { success: false, error: 'Ödeme sistemi yapılandırılamadı (Ayarlar eksik)' }
    }

    try {
        const rnd = String(Date.now())
        const amountStr = data.amount.toFixed(2) // 100.00 formatı
        
        // Temel parametreler
        const baseParams: Record<string, string> = {
            clientid: this.settings!.merchantId,
            storetype: this.settings!.storeType,
            hashAlgorithm: "ver3",
            oid: data.orderId,
            amount: amountStr,
            currency: "949", // TRY
            TranType: "Auth",
            rnd: rnd,
            okurl: data.successUrl,
            failUrl: data.failUrl,
            // Banka sunucu bildirimi: tarayıcı redirect URL'inden ayrı olmalı
            callbackUrl: data.callbackUrl || data.successUrl,
            lang: "tr",
            encoding: "utf-8",
            // Banka sonuç sayfasının tarayıcıyı hemen okUrl'e post etmesi için kısa süre
            refreshtime: "1",
            Instalment: data.installments || ""
        }

        // Hash hesapla
        const hash = this.createHash(baseParams)
        
        // Final parametreler
        const finalParams = {
            ...baseParams,
            hash: hash, // Küçük harf hash parametresi (bazı entegrasyonlarda HASH olarak da istenebilir, burada her ikisi de denenebilir ama v3 genelde hash ister)
            HASH: hash  // Güvenlik için her ikisini de gönderiyoruz
        }

        // Banka URL'i
        const actionUrl = this.settings!.posUrl.startsWith("http") 
            ? this.settings!.posUrl 
            : `https://${this.settings!.posUrl}`

        return {
            success: true,
            redirectUrl: actionUrl, // Frontend bu URL'e POST yapacak
            formParams: finalParams
        }

    } catch (error) {
        console.error('Ödeme isteği hatası:', error)
        return { success: false, error: 'Ödeme isteği oluşturulurken hata oluştu' }
    }
  }

  /**
   * Bankadan dönen callback isteğini doğrular.
   * NestPay: mdStatus 1|2|3|4 + Response=Approved (+ tercihen ProcReturnCode=00) başarılı sayılır.
   * Hash uyuşmazsa ama banka onayı açıksa işlemi reddetmek yerine uyarı ile kabul ederiz
   * (aksi halde banka tahsilatı panelde kaybolabiliyor).
   */
  async verifyCallback(data: Record<string, any>): Promise<{
    success: boolean
    error?: string
    hashValid?: boolean
    bankApproved?: boolean
    bankDeclined?: boolean
    unverified?: boolean
  }> {
    // Anahtar panelden değiştirilebilir; her doğrulamada güncel ayarı kullan
    const ready = await this.initialize()
    if (!ready) {
        return { success: false, unverified: true, error: 'Ödeme ayarları okunamadı, banka cevabı doğrulanamadı' }
    }

    try {
        const incomingHash = (data['HASH'] || data['hash'] || '').toString()
        let hashValid = false

        if (incomingHash) {
            const verifyParams: Record<string, string> = {}
            Object.keys(data).forEach(k => {
                verifyParams[k] = String(data[k])
            })
            const calculatedHash = this.createHash(verifyParams)
            const a = Buffer.from(calculatedHash)
            const b = Buffer.from(incomingHash)
            hashValid = a.length === b.length && crypto.timingSafeEqual(a, b)
        }

        // İmzası doğrulanamayan cevap bankadan geldiği kanıtlanamaz: siparişe dokunulmaz.
        // (Geçmişteki tüm gerçek banka cevaplarının imzası doğrulanıyor.)
        if (!hashValid) {
            console.error('Ziraat cevabı doğrulanamadı (hash yok veya uyuşmuyor)')
            return {
                success: false,
                hashValid: false,
                unverified: true,
                bankApproved: false,
                bankDeclined: false,
                error: 'Banka cevabının imzası doğrulanamadı'
            }
        }

        const response = String(data['Response'] || data['response'] || '').trim().toLowerCase()
        const procReturnCode = String(
            data['ProcReturnCode'] || data['procReturnCode'] || data['PROCRETURNCODE'] || ''
        ).trim()

        const responseOk = response === 'approved'
        const responseDeclined = response === 'declined' || response === 'error'
        const procOk = !procReturnCode || procReturnCode === '00'
        const procFailed = procReturnCode !== '' && procReturnCode !== '00'
        // 3d_pay_hosting'de tahsilat Response=Approved + ProcReturnCode=00 ile kesinleşir.
        // Sunucu bildiriminde mdStatus gelmeyebilir; eksik mdStatus başarıyı iptal etmemeli.
        const bankApproved = responseOk && procOk
        const bankDeclined =
            !bankApproved &&
            (responseDeclined || procFailed)

        if (bankApproved) {
            return { success: true, hashValid: true, bankApproved: true, bankDeclined: false }
        }

        if (!bankDeclined) {
            return {
                success: false,
                hashValid,
                bankApproved: false,
                bankDeclined: false,
                error: 'Banka sonucu eksik veya henüz kesinleşmedi'
            }
        }

        return {
            success: false,
            hashValid,
            bankApproved: false,
            bankDeclined: true,
            error:
                data['ErrMsg'] ||
                data['errmsg'] ||
                data['ErrorMessage'] ||
                data['mdErrorMsg'] ||
                'İşlem banka tarafından reddedildi'
        }
    } catch (error) {
        console.error('Callback doğrulama hatası:', error)
        return { success: false, unverified: true, error: 'Doğrulama sırasında hata oluştu' }
    }
  }

  /**
   * Siparişin bankadaki gerçek durumunu sorgular (Nestpay ORDERSTATUS).
   * Sanal POS panelinde API/sorgulama yetkisi olan kullanıcı gerekir
   * (Ayarlar > Ödeme > Prov Kullanıcı Adı / Şifre).
   */
  async queryOrderStatus(orderId: string): Promise<BankOrderStatus> {
    const init = await this.initialize()
    const s = this.settings
    if (!init || !s) return { state: 'ERROR', message: 'Ödeme ayarları eksik' }
    const apiHost = s.apiUrl || s.posUrl.replace('/est3Dgate', '/api')
    if (!apiHost || !s.provUsername || !s.provPassword) {
      return { state: 'ERROR', message: 'Banka sorgulaması için API URL, kullanıcı adı ve şifre ayarlarda tanımlı olmalı' }
    }

    const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    const xml = `<?xml version="1.0" encoding="UTF-8"?><CC5Request><Name>${esc(s.provUsername)}</Name><Password>${esc(s.provPassword)}</Password><ClientId>${esc(s.merchantId)}</ClientId><OrderId>${esc(orderId)}</OrderId><Extra><ORDERSTATUS>QUERY</ORDERSTATUS></Extra></CC5Request>`
    const url = apiHost.startsWith('http') ? apiHost : `https://${apiHost}`

    let text: string
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'DATA=' + encodeURIComponent(xml),
        cache: 'no-store',
        signal: AbortSignal.timeout(15000)
      })
      text = await res.text()
    } catch (e: any) {
      return { state: 'ERROR', message: `Bankaya ulaşılamadı: ${e?.message || e}` }
    }

    const raw: Record<string, string> = {}
    for (const m of text.matchAll(/<([A-Za-z_]+)>([^<]*)<\/\1>/g)) raw[m[1]] = m[2]
    // ORDERSTATUS alanı "KEY:VALUE\tKEY:VALUE" biçiminde ek bilgi taşır
    if (raw.ORDERSTATUS) {
      for (const part of raw.ORDERSTATUS.split(/\t|\n/)) {
        const i = part.indexOf(':')
        if (i > 0 && !(part.slice(0, i) in raw)) raw[part.slice(0, i)] = part.slice(i + 1)
      }
    }

    const response = (raw.Response || '').toLowerCase()
    const errMsg = raw.ErrMsg || ''
    if (response !== 'approved') {
      if (/no record|kay[ıi]t bulunamad/i.test(errMsg)) return { state: 'NOT_FOUND', message: errMsg }
      if (/not authenticated|yetki/i.test(errMsg)) {
        return { state: 'ERROR', message: 'Banka API kullanıcısının sorgulama yetkisi yok. Ziraat Sanal POS panelinden bu kullanıcıya API/sorgulama yetkisi verilmeli.' }
      }
      return { state: 'ERROR', message: errMsg || 'Banka sorgusu başarısız' }
    }

    // Not: ProcReturnCode=00 sadece sorgunun başarılı olduğunu gösterir, ödemeyi değil.
    const transStat = (raw.TRANS_STAT || '').toUpperCase()
    const procRet = raw.PROC_RET_CD || ''
    const amountRaw = raw.CAPTURE_AMT || raw.ORIG_TRANS_AMT || ''
    const amount = amountRaw ? Number(amountRaw.replace(',', '.')) : undefined
    // C: tamamlandı, S: gün sonu yapıldı, A: onaylandı
    const paid = ['C', 'S', 'A'].includes(transStat) && (procRet === '' || procRet === '00')

    return {
      state: paid ? 'PAID' : (transStat ? 'NOT_PAID' : 'NOT_FOUND'),
      amount,
      transactionId: raw.TRANS_ID || raw.TransId,
      authCode: raw.AUTH_CODE,
      transStat,
      message: errMsg
    }
  }
}

export const ziraatPaymentService = new ZiraatPaymentService()

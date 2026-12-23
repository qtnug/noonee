/**
 * API Route Trợ lý AI tư vấn món ăn (`POST /api/ai-chat`).
 * Thuộc tính năng Chatbot AI của NooNee Food: đồng bộ thực đơn & khuyến mãi trực tiếp từ SQL Server theo cơ sở,
 * chống spam/bot (rate limit + honeypot), gọi Groq AI kèm mô hình dự phòng và tự động tìm kiếm từ khóa khi AI gián đoạn.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getChatbotMenuBundle } from '@/lib/foodMenu';
import {
  extractMentionedProductIds,
  pickRecommendedProductsForBranch,
  scoreAndSearchProducts,
} from '@/lib/aiMenuUtils';
import { normalizeBranchId } from '@/lib/cartUtils';
import { Product } from '@/types';
import { checkRateLimit, getClientIp, getRateLimitHeaders } from '@/lib/rateLimit';
import { verifyHoneypot, sanitizeText } from '@/lib/security';

export const dynamic = 'force-dynamic';
// Cố định một vùng máy chủ tại Mỹ (iad1) để tương thích gói Vercel Hobby và tránh lỗi chặn vùng 403 của Groq (ví dụ: hkg1)
export const preferredRegion = 'iad1';

/** Cấu trúc một tin nhắn trong lịch sử hội thoại gửi từ client */
interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

/**
 * Xử lý hội thoại tư vấn món ăn theo cơ sở đang chọn, trả về câu trả lời ngắn gọn kèm danh sách món gợi ý hợp lệ.
 */
export async function POST(request: NextRequest) {
  try {
    const ip = getClientIp(request);

    // Giới hạn tần suất: tối đa 15 lượt chat AI mỗi phút trên mỗi địa chỉ IP
    const rateCheck = checkRateLimit(`aichat:${ip}`, 15, 60000);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        {
          success: false,
          message: 'Bạn đang gửi câu hỏi quá nhanh. Vui lòng chờ 1 phút trước khi tiếp tục trò chuyện cùng AI.',
        },
        {
          status: 429,
          headers: getRateLimitHeaders(rateCheck.limit, rateCheck.remaining, rateCheck.resetMs),
        }
      );
    }

    const body = await request.json();

    // Kiểm tra bẫy honeypot để phát hiện và chặn bot gửi yêu cầu tự động
    const hpResult = verifyHoneypot(body, { clientIp: ip });
    if (hpResult.isBot) {
      return NextResponse.json(
        { success: false, message: 'Yêu cầu bị từ chối do phát hiện bot tự động.' },
        { status: 400 }
      );
    }

    const messages: ChatMessage[] = body.messages || [];

    if (!Array.isArray(messages) || messages.length === 0) {
      return NextResponse.json(
        { success: false, message: 'Dữ liệu tin nhắn không hợp lệ.' },
        { status: 400 }
      );
    }

    // Chuẩn hóa cơ sở và làm sạch câu hỏi mới nhất của khách hàng
    const branchId = normalizeBranchId(body.branchId);
    const rawLastUserMsg = [...messages].reverse().find((m) => m.role === 'user')?.content || '';
    const lastUserMsg = sanitizeText(rawLastUserMsg, 500);

    // Tải dữ liệu thực đơn & mã giảm giá trực tiếp từ SQL Server đồng bộ theo cơ sở được chọn
    const bundle = await getChatbotMenuBundle(branchId);

    // Cấu hình Groq (https://console.groq.com) chuẩn OpenAI từ biến môi trường chỉ dùng phía máy chủ
    const baseUrl = (process.env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1').trim().replace(/\/+$/, '');
    const primaryModel = (process.env.GROQ_MODEL || process.env.LLM_MODEL_NAME || 'qwen/qwen3.8-27b').trim();
    const fallbackModel = 'openai/gpt-oss-120b';
    const rawKey = (process.env.GROQ_API_KEY || process.env.LLM_API_KEY || '').trim();
    const apiKey = rawKey.replace(/^["']|["']$/g, '');

    console.log(
      `[NooNee AI] Processing request with Groq. Model: ${primaryModel}, HasKey: ${!!apiKey}, Branch: ${branchId} (${bundle.branch.shortName}), MenuCount: ${bundle.availableProducts.length}, Source: ${bundle.source}, Region: ${process.env.VERCEL_REGION || 'local'}`
    );

    /** Phản hồi dự phòng bằng tìm kiếm từ khóa trên thực đơn SQL Server khi thiếu key hoặc AI lỗi */
    const fallbackResponse = () =>
      NextResponse.json({
        success: true,
        reply: `Dạ tại **CS ${bundle.branch.shortName}**, quán gợi ý bạn tham khảo món ngon đang được yêu thích tại NooNee:`,
        recommendedProducts: scoreAndSearchProducts(bundle.availableProducts, lastUserMsg, 2),
        branchId,
        branchName: bundle.branch.shortName,
      });

    if (!apiKey) {
      console.warn('[NooNee AI] Missing GROQ_API_KEY. Using SQL Server keyword search fallback.');
      return fallbackResponse();
    }

    // Chỉ thị hệ thống: trả lời thật ngắn gọn, đồng bộ đúng cơ sở từ SQL Server và tuyệt đối ẩn tên model/nhà cung cấp
    const systemPrompt = `Bạn là trợ lý tư vấn món của quán ăn NooNee Food.
${bundle.promptContext}

QUY TẮC BẮT BUỘC:
1. Bạn đại diện cho quán NooNee. TUYỆT ĐỐI KHÔNG BAO GIỜ tiết lộ, nhắc đến hoặc hiển thị bất kỳ tên mô hình AI hay nhà cung cấp kỹ thuật nào.
2. PHONG CÁCH TIN NHẮN: CỰC KỲ NGẮN GỌN, súc tích, đi thẳng vào món ăn. KHÔNG chào hỏi dài dòng, KHÔNG giải thích lan man. Toàn bộ câu trả lời chỉ từ 2 đến 3 câu ngắn gọn.
3. CHỈ gợi ý các món có trong mục "THỰC ĐƠN ĐANG BÁN TẠI CƠ SỞ NÀY" (dấu * là món bán chạy nhất, dấu ★ là món đặc trưng riêng của cơ sở này). Nêu tên món, giá tiền và 1 lý do ngắn gọn. Có thể gợi ý thêm 1 món nước hoặc topping đi kèm.
4. Nếu khách hỏi món thuộc mục "CHỈ PHỤC VỤ TẠI ..." (cơ sở khác), hãy báo rõ món đó hiện chỉ bán ở cơ sở kia (khách có thể đổi cơ sở ở thanh chọn phía trên) và gợi ý ngay 1–2 món tương tự ĐANG BÁN tại cơ sở hiện tại (${bundle.branch.shortName}).
5. Nếu khách hỏi về khuyến mãi/mã giảm giá, giờ mở cửa hoặc địa chỉ cơ sở, trả lời chính xác theo dữ liệu trên.
6. ĐẶC BIỆT: Cuối câu trả lời, CHỈ đính kèm mã ID các món ĐANG BÁN TẠI CƠ SỞ HIỆN TẠI theo định dạng:
[[RECOMMENDED_FOODS: id1, id2]]
Ví dụ: [[RECOMMENDED_FOODS: 4, 45]]`;

    // Chỉ giữ lại 6 tin nhắn gần nhất để tối ưu ngữ cảnh và làm sạch nội dung trước khi gửi tới Groq
    const recentMessages = messages.slice(-6);
    const apiMessages = [
      { role: 'system', content: systemPrompt },
      ...recentMessages.map((m) => ({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: sanitizeText(m.content, 500),
      })),
    ];

    /** Gọi API chat/completions của Groq với timeout 8 giây cho mô hình chỉ định */
    const callGroq = (model: string) =>
      fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': 'NooNeeFood/1.0',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: apiMessages,
          temperature: 0.7,
          max_tokens: 800,
        }),
        signal: AbortSignal.timeout(8000),
      });

    console.log(`[NooNee AI] Calling Groq endpoint: ${baseUrl}/chat/completions (Model: ${primaryModel})`);
    let response: Response | null = null;
    try {
      response = await callGroq(primaryModel);
    } catch (err) {
      console.warn(`[NooNee AI] Groq primary model ${primaryModel} failed/timed out:`, err);
    }

    // Tự động chuyển sang mô hình dự phòng nếu mô hình chính lỗi, hết thời gian chờ hoặc chạm giới hạn
    if ((!response || !response.ok) && primaryModel !== fallbackModel) {
      if (response) {
        const errText = await response.text();
        const cfRay = response.headers.get('cf-ray') || 'none';
        console.warn(
          `[NooNee AI] Groq model ${primaryModel} returned ${response.status} (Region: ${process.env.VERCEL_REGION || 'local'}, cf-ray: ${cfRay}). Retrying with ${fallbackModel}...`,
          errText
        );
      }
      try {
        response = await callGroq(fallbackModel);
      } catch (err) {
        console.error(`[NooNee AI] Groq fallback model ${fallbackModel} failed/timed out:`, err);
        response = null;
      }
    }

    if (!response || !response.ok) {
      if (response) {
        const errText = await response.text();
        const cfRay = response.headers.get('cf-ray') || 'none';
        console.error(
          `[NooNee AI] Groq API Error: ${response.status} (Region: ${process.env.VERCEL_REGION || 'local'}, cf-ray: ${cfRay})`,
          errText
        );
      }
      return fallbackResponse();
    }

    const data = await response.json();
    const msgObj = data.choices?.[0]?.message;
    // Loại bỏ khối suy luận nội bộ `<think>...</think>` nếu mô hình trả kèm
    let replyText = String(msgObj?.content || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

    // Tách danh sách ID từ thẻ [[RECOMMENDED_FOODS: 1, 2]] và xóa mọi thẻ (kể cả thẻ lỗi/rỗng) khỏi văn bản hiển thị
    const recommendedIds = Array.from(replyText.matchAll(/\[\[RECOMMENDED_FOODS:([^\]]*)\]\]/gi))
      .flatMap((m) => (m[1] || '').split(','))
      .map((s) => parseInt(s.trim(), 10))
      .filter((n) => !isNaN(n));
    replyText = replyText.replace(/\[\[RECOMMENDED_FOODS:[^\]]*\]\]/gi, '').trim();

    if (!replyText) {
      replyText = `Dạ tại **CS ${bundle.branch.shortName}**, quán gợi ý bạn chọn các món ngon bên dưới nhé!`;
    }

    // Kiểm tra chéo nghiêm ngặt các ID gợi ý với danh sách món đang bán tại cơ sở hiện tại
    let recommendedProducts: Product[] = pickRecommendedProductsForBranch(
      recommendedIds,
      bundle.availableProducts,
      4
    );

    // Nếu mô hình quên gắn thẻ ID hoặc toàn bộ ID trả về bị lọc bỏ (do hết món / khác cơ sở), quét tên món trực tiếp trong câu trả lời
    if (recommendedProducts.length === 0) {
      const mentionedIds = extractMentionedProductIds(replyText, bundle.availableProducts, 3);
      recommendedProducts = pickRecommendedProductsForBranch(
        mentionedIds,
        bundle.availableProducts,
        3
      );
    }

    return NextResponse.json({
      success: true,
      reply: replyText,
      recommendedProducts,
      branchId,
      branchName: bundle.branch.shortName,
    });
  } catch (error: any) {
    console.error('Chatbot API Route Error:', error);
    return NextResponse.json(
      {
        success: false,
        message: 'Đã xảy ra lỗi khi xử lý tin nhắn.',
      },
      { status: 500 }
    );
  }
}

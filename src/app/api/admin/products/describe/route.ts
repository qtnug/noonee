import { NextRequest, NextResponse } from 'next/server';
import { resolveLiveUser, AuthError } from '@/lib/auth';
import { checkRateLimit, getClientIp, getRateLimitHeaders } from '@/lib/rateLimit';
import { sanitizeText } from '@/lib/security';
import { cleanGeneratedDishDescription } from '@/lib/aiMenuUtils';

export const dynamic = 'force-dynamic';
export const preferredRegion = 'iad1';

const SYSTEM_PROMPT = `Bạn là người viết mô tả thực đơn cho quán ăn Việt Nam NooNee Food.
QUY TẮC BẮT BUỘC:
1. Chỉ viết đúng 1 đoạn ngắn (1-2 câu, khoảng 20-45 từ) bằng tiếng Việt, tự nhiên và hấp dẫn, CHỈ mô tả bản thân món ăn (nguyên liệu chính, cách chế biến, hương vị, kết cấu).
2. TUYỆT ĐỐI KHÔNG nhắc đến giá tiền, khuyến mãi, topping chọn thêm, món gọi thêm, thời gian nấu, cơ sở/chi nhánh, hay lời chào/dẫn nhập.
3. Không dùng markdown, gạch đầu dòng, tiêu đề hay dấu ngoặc kép bao quanh. Chỉ trả về đúng nội dung mô tả thuần văn bản.`;

export async function POST(request: NextRequest) {
  try {
    const ip = getClientIp(request);
    const rateCheck = checkRateLimit(`admin_product_describe:${ip}`, 20, 60000);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { success: false, message: 'Bạn gọi gợi ý quá nhanh. Vui lòng thử lại sau 1 phút.' },
        {
          status: 429,
          headers: getRateLimitHeaders(rateCheck.limit, rateCheck.remaining, rateCheck.resetMs),
        }
      );
    }

    let liveUser;
    try {
      liveUser = await resolveLiveUser(request);
    } catch (authErr) {
      if (authErr instanceof AuthError) {
        return NextResponse.json({ success: false, message: authErr.message }, { status: authErr.status });
      }
      throw authErr;
    }

    if (liveUser.role !== 'admin' && liveUser.role !== 'manager') {
      return NextResponse.json(
        { success: false, message: 'Bạn không có quyền sử dụng tính năng này' },
        { status: 403 }
      );
    }

    const body = await request.json().catch(() => null);
    const dishName = sanitizeText(body?.name, 150);
    if (!dishName) {
      return NextResponse.json(
        { success: false, message: 'Vui lòng nhập tên món ăn trước khi gợi ý mô tả' },
        { status: 400 }
      );
    }

    const baseUrl = (process.env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1').trim().replace(/\/+$/, '');
    const primaryModel = (process.env.GROQ_MODEL || process.env.LLM_MODEL_NAME || 'qwen/qwen3.8-27b').trim();
    const fallbackModel = 'openai/gpt-oss-120b';
    const apiKey = (process.env.GROQ_API_KEY || process.env.LLM_API_KEY || '').trim().replace(/^["']|["']$/g, '');

    if (!apiKey) {
      return NextResponse.json(
        { success: false, message: 'Chưa cấu hình GROQ_API_KEY trên máy chủ' },
        { status: 503 }
      );
    }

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
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: `Tên món ăn: ${dishName}` },
          ],
          temperature: 0.6,
          max_tokens: 500,
        }),
        signal: AbortSignal.timeout(8000),
      });

    let response: Response | null = null;
    try {
      response = await callGroq(primaryModel);
    } catch (err) {
      console.warn(`[NooNee AI Describe] Primary model ${primaryModel} failed:`, err);
    }

    if ((!response || !response.ok) && primaryModel !== fallbackModel) {
      try {
        response = await callGroq(fallbackModel);
      } catch (err) {
        console.error(`[NooNee AI Describe] Fallback model ${fallbackModel} failed:`, err);
        response = null;
      }
    }

    if (!response || !response.ok) {
      return NextResponse.json(
        { success: false, message: 'Không thể kết nối Groq AI lúc này, vui lòng thử lại sau' },
        { status: 502 }
      );
    }

    const data = await response.json().catch(() => null);
    const description = cleanGeneratedDishDescription(data?.choices?.[0]?.message?.content || '');
    if (!description) {
      return NextResponse.json(
        { success: false, message: 'AI chưa tạo được mô tả phù hợp, vui lòng thử lại' },
        { status: 502 }
      );
    }

    return NextResponse.json({ success: true, description });
  } catch (error) {
    console.error('Admin product describe error:', error);
    return NextResponse.json(
      { success: false, message: 'Đã xảy ra lỗi khi gợi ý mô tả món ăn' },
      { status: 500 }
    );
  }
}

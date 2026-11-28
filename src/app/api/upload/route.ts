import { NextRequest, NextResponse } from 'next/server';
import cloudinary from '@/lib/cloudinary';
import { resolveLiveUser, AuthError } from '@/lib/auth';
import { hasValidImageMagicBytes } from '@/lib/security';

export const runtime = 'nodejs';

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
]);

export async function POST(request: NextRequest) {
  try {
    try {
      const liveUser = await resolveLiveUser(request);
      if (liveUser.role !== 'admin' && liveUser.role !== 'manager') {
        return NextResponse.json(
          { success: false, message: 'Bạn không có quyền tải ảnh lên' },
          { status: 403 }
        );
      }
    } catch (authErr) {
      if (authErr instanceof AuthError) {
        return NextResponse.json({ success: false, message: authErr.message }, { status: authErr.status });
      }
      throw authErr;
    }

    // Verify Cloudinary configuration
    const isConfigured = Boolean(
      process.env.CLOUDINARY_URL ||
        (process.env.CLOUDINARY_CLOUD_NAME &&
          process.env.CLOUDINARY_API_KEY &&
          process.env.CLOUDINARY_API_SECRET)
    );

    if (!isConfigured) {
      return NextResponse.json(
        {
          success: false,
          message:
            'Chưa cấu hình Cloudinary trong .env.local. Vui lòng thêm CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET.',
        },
        { status: 500 }
      );
    }

    const formData = await request.formData();
    const file = formData.get('file') as File | null;

    if (!file) {
      return NextResponse.json(
        { success: false, message: 'Vui lòng chọn 1 file hình ảnh để tải lên' },
        { status: 400 }
      );
    }

    // Check mime type against safe raster whitelist (blocks SVG/XSS)
    if (!ALLOWED_IMAGE_MIME_TYPES.has((file.type || '').toLowerCase())) {
      return NextResponse.json(
        { success: false, message: 'Chỉ chấp nhận file ảnh JPG, PNG, WEBP, GIF hoặc AVIF' },
        { status: 400 }
      );
    }

    // Size limit check (max 10MB)
    const MAX_SIZE = 10 * 1024 * 1024;
    if (file.size > MAX_SIZE) {
      return NextResponse.json(
        { success: false, message: 'Dung lượng ảnh tối đa cho phép là 10MB' },
        { status: 400 }
      );
    }

    // Convert file to Buffer & verify magic bytes
    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    if (!hasValidImageMagicBytes(buffer)) {
      return NextResponse.json(
        { success: false, message: 'Nội dung file không phải định dạng ảnh hợp lệ' },
        { status: 400 }
      );
    }

    // Upload to Cloudinary stream
    const uploadResult = await new Promise<{ secure_url: string; public_id: string }>(
      (resolve, reject) => {
        const uploadStream = cloudinary.uploader.upload_stream(
          {
            folder: 'noonee_products',
            resource_type: 'image',
            transformation: [
              {
                width: 800,
                height: 800,
                crop: 'fill',
                gravity: 'auto',
                aspect_ratio: '1.0',
                quality: 'auto',
                fetch_format: 'auto',
              },
            ],
          },
          (error, result) => {
            if (error || !result) {
              reject(error || new Error('Upload lên Cloudinary thất bại'));
            } else {
              const squareUrl = cloudinary.url(result.public_id, {
                transformation: [
                  { width: 800, height: 800, crop: 'fill', gravity: 'auto', quality: 'auto', fetch_format: 'auto' }
                ],
                secure: true
              });
              resolve({
                secure_url: squareUrl || result.secure_url,
                public_id: result.public_id,
              });
            }
          }
        );
        uploadStream.end(buffer);
      }
    );

    return NextResponse.json({
      success: true,
      url: uploadResult.secure_url,
      publicId: uploadResult.public_id,
      message: 'Tải ảnh lên Cloudinary thành công!',
    });
  } catch (error: any) {
    console.error('Lỗi khi upload Cloudinary:', error);
    return NextResponse.json(
      {
        success: false,
        message: 'Có lỗi xảy ra khi xử lý và lưu trữ ảnh',
      },
      { status: 500 }
    );
  }
}

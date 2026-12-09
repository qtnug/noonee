---
description: Quy tắc Git tự động commit sau khi hoàn thành thay đổi và không tự ý push.
---

# Git Workflow Rules

- **Auto-commit after changes:** Mỗi khi hoàn thành và kiểm tra xong (test / typecheck) một yêu cầu chỉnh sửa code hoặc cấu hình, tự động `git add` đúng các file vừa thay đổi thuộc phạm vi yêu cầu (không gom nhầm file nhạy cảm/ngoài phạm vi) và `git commit` với thông điệp Conventional Commits ngắn gọn.
- **Never push automatically:** Không chạy `git push` trừ khi người dùng yêu cầu rõ ràng. Nếu được yêu cầu push, luôn đặt `GIT_TERMINAL_PROMPT=0` và `GCM_INTERACTIVE=never` để tránh treo terminal khi thiếu xác thực tương tác.

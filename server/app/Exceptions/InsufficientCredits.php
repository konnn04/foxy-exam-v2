<?php

namespace App\Exceptions;

use RuntimeException;

class InsufficientCredits extends RuntimeException
{
    public function __construct(public readonly string $kind, public readonly int $balance, public readonly int $needed)
    {
        parent::__construct($kind === 'exam'
            ? "Đơn vị đã hết credit thi (còn {$balance}, cần {$needed}). Liên hệ quản trị nền tảng để nạp thêm hoặc gia hạn gói."
            : "Đơn vị đã hết credit AI (còn {$balance}, cần {$needed}). Liên hệ quản trị nền tảng để nạp thêm, hoặc nhập khoá API riêng ở Cài đặt tổ chức → Trợ lý AI.");
    }
}

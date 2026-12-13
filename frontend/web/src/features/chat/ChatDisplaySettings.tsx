import React from 'react';
import { ALargeSmall } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { CHAT_FONTS, CHAT_TEXT_SIZES, type ChatDisplay, type ChatFont, type ChatTextSize } from './chatDisplay';

interface ChatDisplaySettingsProps {
  value: ChatDisplay;
  onChange: (value: ChatDisplay) => void;
}

/** Nút chỉnh cỡ chữ và kiểu chữ của khung chat (lưu trên trình duyệt). */
export const ChatDisplaySettings: React.FC<ChatDisplaySettingsProps> = ({ value, onChange }) => (
  <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Chỉnh cỡ chữ và kiểu chữ"
        title="Cỡ chữ và kiểu chữ"
        className="h-8 w-8 text-muted-foreground hover:text-foreground"
      >
        <ALargeSmall className="w-4.5 h-4.5" />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="w-48">
      <DropdownMenuLabel className="text-xs">Cỡ chữ</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={value.size} onValueChange={(size) => onChange({ ...value, size: size as ChatTextSize })}>
        {Object.entries(CHAT_TEXT_SIZES).map(([key, { label }]) => (
          <DropdownMenuRadioItem key={key} value={key} onSelect={(e) => e.preventDefault()} className="text-xs">
            {label}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
      <DropdownMenuSeparator />
      <DropdownMenuLabel className="text-xs">Kiểu chữ</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={value.font} onValueChange={(font) => onChange({ ...value, font: font as ChatFont })}>
        {Object.entries(CHAT_FONTS).map(([key, { label, css }]) => (
          <DropdownMenuRadioItem
            key={key}
            value={key}
            onSelect={(e) => e.preventDefault()}
            className="text-xs"
            style={{ fontFamily: css }}
          >
            {label}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </DropdownMenuContent>
  </DropdownMenu>
);

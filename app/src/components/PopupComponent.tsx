import { faXmark } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useRef, type ReactNode } from 'react'

export function PopupComponent({
  title,
  children,
  onClose,
  closeOnBackdrop = true,
  wide = false,
}: {
  title: string
  children: ReactNode
  onClose: () => void
  closeOnBackdrop?: boolean
  wide?: boolean
}) {
  const backdropPress = useRef<{ x: number; y: number; id: number } | null>(null)
  const backdropClick = useRef(false)
  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-emerald-950/40 px-4"
      onPointerDown={(event) => {
        backdropClick.current = false
        backdropPress.current = closeOnBackdrop && event.target === event.currentTarget && event.button === 0
          ? { x: event.clientX, y: event.clientY, id: event.pointerId }
          : null
      }}
      onPointerUp={(event) => {
        const press = backdropPress.current
        backdropClick.current = Boolean(press && event.target === event.currentTarget && press.id === event.pointerId
          && Math.hypot(event.clientX - press.x, event.clientY - press.y) < 8)
        backdropPress.current = null
      }}
      onPointerCancel={() => {
        backdropPress.current = null
        backdropClick.current = false
      }}
      onClick={(event) => {
        if (closeOnBackdrop && backdropClick.current && event.target === event.currentTarget) onClose()
        backdropClick.current = false
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`relative flex max-h-[85dvh] w-full ${wide?'max-w-4xl':'max-w-sm'} flex-col overflow-hidden rounded-3xl bg-white shadow-xl shadow-emerald-900/20`}
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          aria-label="סגירה"
          onClick={onClose}
          className="absolute top-3 left-3 z-10 flex size-7 items-center justify-center rounded-full text-emerald-800 hover:bg-emerald-50"
        >
          <FontAwesomeIcon icon={faXmark} />
        </button>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-5 pt-12 pb-5">
          {children}
        </div>
      </div>
    </div>
  )
}


import { useEffect, useRef } from 'react'

/**
 * Accessible native <dialog> shell with closedby="any" light-dismiss,
 * Safari fallback pointer check, and top-layer scroll containment.
 */
export default function ModalShell({
  open,
  onClose,
  ariaLabel,
  ariaLabelledBy,
  variant = 'modal', // 'modal' | 'modal-sm' | 'drawer-right'
  children,
}) {
  const dialogRef = useRef(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open && !dialog.open) {
      dialog.showModal()
    } else if (!open && dialog.open) {
      dialog.close()
    }
  }, [open])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    const handleClose = () => {
      dialog.returnValue = ''
      if (open) onClose?.()
    }

    dialog.addEventListener('close', handleClose)

    // Progressive enhancement fallback where <dialog closedby="any"> is unsupported
    let cleanupFallback = null
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      let pressedOutside = false
      const isOutside = (e) => {
        const rect = dialog.getBoundingClientRect()
        return (
          e.clientX < rect.left ||
          e.clientX > rect.right ||
          e.clientY < rect.top ||
          e.clientY > rect.bottom
        )
      }
      const onPointerDown = (e) => {
        pressedOutside = isOutside(e)
      }
      const onPointerUp = (e) => {
        if (pressedOutside && isOutside(e) && dialog.open) {
          dialog.close()
        }
        pressedOutside = false
      }
      dialog.addEventListener('pointerdown', onPointerDown)
      dialog.addEventListener('pointerup', onPointerUp)
      cleanupFallback = () => {
        dialog.removeEventListener('pointerdown', onPointerDown)
        dialog.removeEventListener('pointerup', onPointerUp)
      }
    }

    return () => {
      dialog.removeEventListener('close', handleClose)
      cleanupFallback?.()
    }
  }, [open, onClose])

  const className =
    variant === 'drawer-right'
      ? 'twiggy-drawer-right'
      : variant === 'modal-sm'
        ? 'twiggy-modal twiggy-modal-sm'
        : 'twiggy-modal'

  return (
    <dialog
      ref={dialogRef}
      closedby="any"
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      className={className}
    >
      {open ? children : null}
    </dialog>
  )
}

'use client';

import { useMemo } from 'react';
import { isMissingProfile } from '@/lib/profile-recovery';
import {
  economicBreakdown,
  reconcileReservationsWithLoans,
} from '@/lib/business-rules';
import { appConfig } from '@/config/app-config';
import { categoryIds } from '@/config/reference-data';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation } from 'react-router-dom';
import { FirebaseError } from 'firebase/app';
import { useAuth } from '@/features/auth/AuthProvider';
import { authService } from '@/services/auth/auth.service';
import { passwordResetOutcome } from '@/lib/password-reset';
import { withLoanEvidence } from '@/lib/loan-evidence';
import { withMoneyFromTransactions } from '@/lib/loan-money';
import { withRatedBy } from '@/lib/loan-ratings';
import { backendCatalogService } from '@/services/catalog-api.service';
import { evidenceService } from '@/services/evidence.service';
import { identityService } from '@/services/identity.service';
import { loansService } from '@/services/loans.service';
import { notificationsService } from '@/services/notifications.service';
import { backendPaymentsService } from '@/services/payments-api.service';
import { reputationService } from '@/services/reputation.service';
import { requestsService } from '@/services/requests.service';
import { reservationsService } from '@/services/reservations.service';
import { DomainError } from '@/services/api/http-client';
import {
  isTrustedCheckoutUrl,
  rememberCheckout,
} from '@/lib/payments-checkout';
import {
  mapCurrentStudent,
  mapIncident,
  mapListing,
  mapLoan,
  mapNotification,
  mapPublicStudent,
  mapRating,
  mapRequest,
  mapReservation,
  mapTransaction,
} from '@/services/api/mappers/domain';
import type {
  BackendRow,
  CreatePublicationRequestDto,
  PublicationSnapshotDto,
  UpdatePublicationRequestDto,
} from '@/services/api/dto/backend';
import type { MessageKey } from '@/lib/i18n/types';
import type {
  AppState,
  Evidence,
  Incident,
  IncidentDecision,
  Listing,
  ListingStatus,
  PaymentPurpose,
  User,
} from '@/types/domain';

export interface ActionResult {
  ok: boolean;
  message: MessageKey;
  id?: string;
  detail?: string;
}

export type NewListing = Omit<
  Listing,
  'id' | 'ownerId' | 'status' | 'createdAt'
>;
export interface RegisterUser {
  name: string;
  email: string;
  phone: string;
  universityId: string;
  campus: string;
  career: string;
  cycle: string;
  password: string;
}
export type ProfileUpdate = Partial<
  Pick<User, 'avatar' | 'career' | 'cycle' | 'campus' | 'phone'>
>;

const success = (message: MessageKey, id?: string): ActionResult => ({
  ok: true,
  message,
  id,
});
const failure = (
  message: MessageKey = 'common.requestFailed',
  detail?: string,
): ActionResult => ({ ok: false, message, detail });
const failureFrom = (reason: unknown): ActionResult => {
  if (!(reason instanceof DomainError)) return failure();
  const message = `httpErrors.${reason.code}` as MessageKey;
  const detail = reason.message !== reason.code ? reason.message : undefined;
  return { ok: false, message, detail };
};
const unsupported = (..._args: unknown[]) =>
  Promise.resolve(failure('common.backendGap'));

const queryKeys = {
  me: ['me'] as const,
  listings: ['listings'] as const,
  requests: ['requests'] as const,
  reservations: ['reservations'] as const,
  loans: ['loans'] as const,
  incidents: ['incidents'] as const,
  notifications: ['notifications'] as const,
  terms: ['terms'] as const,
};

function publicationBody(
  listing: Partial<NewListing>,
): UpdatePublicationRequestDto {
  const detalles: UpdatePublicationRequestDto['detalles'] = {
    ...(listing.category ? { categoriaId: categoryIds[listing.category] } : {}),
    ...(listing.title ? { titulo: listing.title } : {}),
    ...(listing.description ? { descripcion: listing.description } : {}),
    ...(listing.condition ? { condicionObjeto: listing.condition } : {}),
    ...(listing.universityId ? { universidad: listing.universityId } : {}),
    ...(listing.campus ? { campus: listing.campus } : {}),
    ...(listing.location ? { ubicacion: listing.location } : {}),
  };
  const condiciones: UpdatePublicationRequestDto['condiciones'] = {
    ...(listing.exchangePlace
      ? { lugarIntercambio: listing.exchangePlace }
      : {}),
    ...(listing.dailyRate !== undefined
      ? { tarifaDiaria: listing.dailyRate }
      : {}),
    ...(listing.guaranteeAmount !== undefined
      ? { garantiaMonetaria: listing.guaranteeAmount }
      : {}),
    ...(listing.terms?.usage ? { condicionesUso: listing.terms.usage } : {}),
    ...(listing.terms?.delivery
      ? { condicionesEntrega: listing.terms.delivery }
      : {}),
    ...(listing.terms?.returnPolicy
      ? { condicionesDevolucion: listing.terms.returnPolicy }
      : {}),
    ...(listing.terms?.cancellation
      ? { condicionesCancelacion: listing.terms.cancellation }
      : {}),
  };
  return {
    ...(Object.keys(detalles).length ? { detalles } : {}),
    ...(Object.keys(condiciones).length ? { condiciones } : {}),
  };
}

function snapshotDiffers(
  listing: Listing,
  snapshot: PublicationSnapshotDto,
): boolean {
  return (
    listing.dailyRate !== Number(snapshot.tarifa_diaria) ||
    listing.guaranteeAmount !== Number(snapshot.garantia_monetaria ?? 0) ||
    listing.exchangePlace !== snapshot.lugar_intercambio ||
    listing.terms.usage !== snapshot.condiciones_uso ||
    listing.terms.delivery !== snapshot.condiciones_entrega ||
    listing.terms.returnPolicy !== snapshot.condiciones_devolucion ||
    listing.terms.cancellation !== snapshot.condiciones_cancelacion
  );
}

const incidentType = (type: Incident['type']) =>
  ({
    DAMAGE: 'DANIO',
    LOSS: 'PERDIDA',
    LATE_RETURN: 'RETRASO',
    NON_RETURN: 'NO_DEVOLUCION',
    OTHER: 'OTRO',
  })[type];

export function useLendUp() {
  const { user: firebaseUser, ready, emailVerified } = useAuth();
  const location = useLocation();
  const queryClient = useQueryClient();
  const meQuery = useQuery({
    queryKey: [...queryKeys.me, firebaseUser?.uid],
    queryFn: ({ signal }) => identityService.me(signal),
    enabled: Boolean(firebaseUser),
    retry: false,
  });
  const currentUser = meQuery.data
    ? mapCurrentStudent(meQuery.data)
    : undefined;
  const enabled = Boolean(currentUser) && emailVerified;

  const listingsQuery = useQuery({
    queryKey: queryKeys.listings,
    queryFn: ({ signal }) => backendCatalogService.listings(signal),
    enabled,
  });
  const requestsQuery = useQuery({
    queryKey: queryKeys.requests,
    queryFn: ({ signal }) => requestsService.list({}, signal),
    enabled,
  });
  const reservationsQuery = useQuery({
    queryKey: queryKeys.reservations,
    queryFn: ({ signal }) => reservationsService.list(undefined, signal),
    enabled,
  });
  const loansQuery = useQuery({
    queryKey: queryKeys.loans,
    queryFn: async ({ signal }) =>
      withLoanEvidence(await loansService.list(undefined, signal), (id) =>
        evidenceService.forLoan(id, signal),
      ),
    enabled,
  });
  const notificationsQuery = useQuery({
    queryKey: queryKeys.notifications,
    queryFn: ({ signal }) => notificationsService.list(signal),
    enabled,
  });
  const termsQuery = useQuery({
    queryKey: queryKeys.terms,
    queryFn: ({ signal }) => identityService.terms(signal),
    enabled: true,
    staleTime: 60_000,
  });
  const adminIncidentsQuery = useQuery({
    queryKey: [...queryKeys.incidents, currentUser?.id, currentUser?.role],
    queryFn: ({ signal }) =>
      currentUser?.role === 'ADMIN'
        ? evidenceService.adminIncidents({}, signal)
        : evidenceService.list(signal),
    enabled,
  });
  const incidentRouteId = location.pathname.match(
    /^\/(?:admin\/)?incidents\/([^/]+)$/,
  )?.[1];
  const incidentDetailQuery = useQuery({
    queryKey: ['incident', incidentRouteId, currentUser?.id],
    queryFn: ({ signal }) => evidenceService.incident(incidentRouteId!, signal),
    enabled: enabled && Boolean(incidentRouteId),
  });

  const incidentRows = [
    ...(incidentDetailQuery.data ? [incidentDetailQuery.data] : []),
    ...(adminIncidentsQuery.data ?? []),
  ].filter(
    (row, index, rows) =>
      rows.findIndex((candidate) => candidate.id === row.id) === index,
  );
  const uniqueRows = (rows: BackendRow[]) =>
    rows.filter(
      (row, index) =>
        rows.findIndex((candidate) => candidate.id === row.id) === index,
    );
  const listings = (listingsQuery.data ?? []).map(mapListing);
  const requests = (requestsQuery.data ?? []).map(mapRequest);
  const incidentAgreements = new Map(incidentRows.flatMap((row) => {
    const agreement = row.reserva as BackendRow | undefined;
    return agreement?.id ? [[String(agreement.id), agreement] as const] : [];
  }));
  const mappedReservations = uniqueRows([
    ...(reservationsQuery.data ?? []),
    ...[...incidentAgreements.values()].filter((agreement) => agreement.solicitud_id),
  ]).map((row) =>
    mapReservation(
      row,
      requests.find((request) => request.id === String(row.solicitud_id ?? '')),
    ),
  );
  const loans = uniqueRows([
    ...incidentRows.flatMap((row) =>
      row.prestamo ? [row.prestamo as BackendRow] : [],
    ),
    ...(loansQuery.data ?? []),
  ]).map((row) => {
    const reservationId = String(row.reserva_id ?? '');
    const agreement = incidentAgreements.get(reservationId);
    return mapLoan(row, mappedReservations.find((reservation) => reservation.id === reservationId)
      ?? (agreement ? mapReservation(agreement) : undefined));
  });
  const reservations = reconcileReservationsWithLoans(
    mappedReservations,
    loans,
  );
  const incidents = incidentRows.map(mapIncident);

  const publicProfileRouteId =
    location.pathname.match(/^\/users\/([^/]+)$/)?.[1];
  const relatedUserIds = Array.from(
    new Set(
      [
        ...listings.map((item) => item.ownerId),
        ...requests.flatMap((item) => [item.borrowerId, item.lenderId]),
        ...loans.flatMap((item) => [item.borrowerId, item.lenderId]),
        ...incidents.map((item) => item.reportedBy),
        ...(publicProfileRouteId ? [publicProfileRouteId] : []),
      ].filter((id) => id && id !== currentUser?.id),
    ),
  );
  const publicUserQueries = useQueries({
    queries: relatedUserIds.map((id) => ({
      queryKey: ['student', id],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        identityService.student(id, signal),
      enabled,
      staleTime: 30_000,
    })),
  });
  const contactReservationId =
    location.pathname.match(/^\/reservations\/([^/]+)$/)?.[1] ??
    loans.find(
      (loan) => loan.id === location.pathname.match(/^\/loans\/([^/]+)$/)?.[1],
    )?.reservationId;
  const contactTargets = reservations.filter(
    (reservation) =>
      reservation.id === contactReservationId &&
      ['CONFIRMED', 'ACTIVATED'].includes(reservation.status) &&
      (reservation.borrowerId === currentUser?.id ||
        reservation.lenderId === currentUser?.id),
  );
  const contactQueries = useQueries({
    queries: contactTargets.map((reservation) => ({
      queryKey: ['reservation-contact', reservation.id, currentUser?.id],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        reservationsService.contact(reservation.id, signal),
      enabled,
      staleTime: 30_000,
    })),
  });
  const reputationQueries = useQueries({
    queries: [currentUser?.id, ...relatedUserIds].filter(Boolean).map((id) => ({
      queryKey: ['reputation', id],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        reputationService.get(id!, signal),
      enabled,
      staleTime: 30_000,
    })),
  });
  const transactionQueries = useQueries({
    // Pagos solo muestra las transacciones a los participantes: el administrador no las pide.
    queries: loans
      .filter(
        (loan) =>
          loan.borrowerId === currentUser?.id ||
          loan.lenderId === currentUser?.id,
      )
      .map((loan) => ({
      queryKey: ['transactions', loan.id],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        backendPaymentsService.transactions(loan.id, signal),
      enabled,
    })),
  });

  const contactPhones = new Map(
    contactTargets.flatMap((reservation, index) => {
      const phone = contactQueries[index]?.data?.telefono?.trim();
      if (!phone || !currentUser) return [];
      const counterpartyId =
        reservation.borrowerId === currentUser.id
          ? reservation.lenderId
          : reservation.borrowerId;
      return [[counterpartyId, phone] as const];
    }),
  );
  const users = [
    ...(currentUser ? [currentUser] : []),
    ...publicUserQueries.flatMap((query) =>
      query.data ? [mapPublicStudent(query.data)] : [],
    ),
  ].map((user) => ({
    ...user,
    phone: user.phone || contactPhones.get(user.id) || '',
  }));
  const ratings = reputationQueries.flatMap(
    (query) => query.data?.calificaciones.map(mapRating) ?? [],
  );
  const transactions = transactionQueries.flatMap((query) =>
    (query.data ?? []).map((row) => mapTransaction(row, currentUser?.id ?? '')),
  );
  const settledLoans = loans.map((loan) =>
    withRatedBy(withMoneyFromTransactions(loan, transactions), ratings),
  );
  const termsAccepted = Boolean(
    termsQuery.data?.version_terminos &&
    termsQuery.data?.version_descargo &&
    meQuery.data?.usuario.version_terminos_aceptada ===
      termsQuery.data.version_terminos &&
    meQuery.data?.usuario.version_descargo_aceptada ===
      termsQuery.data.version_descargo,
  );
  const termsAvailable = Boolean(
    termsQuery.data?.version_terminos &&
    termsQuery.data?.version_descargo &&
    termsQuery.data?.contenido,
  );

  const state: AppState = useMemo(
    () => ({
      currentUserId: currentUser?.id ?? '',
      authenticated: Boolean(firebaseUser),
      termsAcceptances:
        termsAccepted && currentUser
          ? [
              {
                userId: currentUser.id,
                version: String(
                  meQuery.data?.usuario.version_terminos_aceptada,
                ),
                acceptedAt: String(meQuery.data?.usuario.aceptados_en ?? ''),
              },
            ]
          : [],
      users,
      listings,
      requests,
      reservations,
      loans: settledLoans,
      incidents,
      analyses: [],
      ratings,
      notifications: (notificationsQuery.data ?? [])
        .filter((row) => row.estado === 'DISPONIBLE' || row.estado === 'LEIDA')
        .map(mapNotification),
      reminders: [],
      transactions,
    }),
    [
      currentUser,
      firebaseUser,
      termsAccepted,
      meQuery.data,
      users,
      listings,
      requests,
      reservations,
      settledLoans,
      incidents,
      ratings,
      notificationsQuery.data,
      transactions,
    ],
  );

  const invalidate = async (...keys: readonly (readonly string[])[]) =>
    Promise.all(
      keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })),
    );
  const action = async (
    operation: () => Promise<unknown>,
    message: MessageKey,
    keys: readonly (readonly string[])[] = [],
  ) => {
    try {
      const result = (await operation()) as BackendRow | undefined;
      await invalidate(...keys);
      return success(message, result?.id ? String(result.id) : undefined);
    } catch (reason) {
      return failureFrom(reason);
    }
  };

  const login = async (email: string, password: string) => {
    try {
      await authService.login(email, password);
      await queryClient.invalidateQueries();
      return success('results.auth.signedIn');
    } catch (reason) {
      return reason instanceof FirebaseError &&
        [
          'auth/invalid-credential',
          'auth/user-not-found',
          'auth/wrong-password',
        ].includes(reason.code)
        ? failure('auth.errors.INVALID_CREDENTIALS')
        : failure();
    }
  };
  const requestPasswordReset = async (email: string): Promise<ActionResult> => {
    try {
      await authService.sendPasswordReset(email.trim());
      return passwordResetOutcome();
    } catch (reason) {
      return passwordResetOutcome(
        reason instanceof FirebaseError ? reason.code : undefined,
      );
    }
  };
  const logout = async () => {
    await authService.logout();
    queryClient.clear();
  };
  const registerUser = async (data: RegisterUser) => {
    try {
      const activeUser = authService.currentUser();
      if (
        activeUser?.email &&
        activeUser.email.toLowerCase() !== data.email.trim().toLowerCase()
      ) {
        return failure('auth.errors.SESSION_EMAIL_MISMATCH');
      }
      if (!activeUser) await authService.register(data.email, data.password);
      const result = await identityService.register({
        correo_institucional: data.email,
        nombre: data.name,
        campus: data.campus,
        carrera: data.career,
        ciclo: Number(data.cycle),
        telefono: data.phone,
      });
      if (!authService.currentUser()?.emailVerified) {
        await authService.sendVerification().catch(() => undefined);
      }
      await invalidate(queryKeys.me);
      return success('results.auth.registered', String(result.id ?? ''));
    } catch (reason) {
      if (
        reason instanceof FirebaseError &&
        reason.code === 'auth/email-already-in-use'
      )
        return failure('auth.errors.EMAIL_TAKEN');
      return failureFrom(reason);
    }
  };
  const requestVerification = (reference: string) => {
    if (!firebaseUser)
      return Promise.resolve(failure('results.verification.notAllowed'));
    if (!reference.trim())
      return Promise.resolve(failure('common.requestFailed'));
    return action(
      () => identityService.requestVerification(reference.trim()),
      'results.verification.sent',
      [queryKeys.me],
    );
  };
  const updateProfile = (data: ProfileUpdate) =>
    action(
      () =>
        identityService.updateMe({
          telefono: data.phone,
          campus: data.campus,
          carrera: data.career,
          ciclo: data.cycle ? Number(data.cycle) : undefined,
          foto_url: data.avatar,
        }),
      'results.profile.saved',
      [queryKeys.me],
    );
  const acceptTerms = () => {
    const terms = termsQuery.data;
    const termsVersion = String(terms?.version_terminos ?? '');
    const disclaimerVersion = String(terms?.version_descargo ?? '');
    if (!termsVersion || !disclaimerVersion) return unsupported();
    return action(
      () => identityService.acceptTerms(termsVersion, disclaimerVersion),
      'results.terms.accepted',
      [queryKeys.me],
    );
  };
  const createListing = async (listing: NewListing) => {
    try {
      const body = publicationBody(listing);
      const row = await backendCatalogService.create({
        detalles: body.detalles as CreatePublicationRequestDto['detalles'],
        condiciones: {
          ...body.condiciones,
          moneda: 'PEN',
        } as CreatePublicationRequestDto['condiciones'],
      });
      await invalidate(queryKeys.listings);
      return success('results.listing.published', String(row.id ?? ''));
    } catch (reason) {
      return failureFrom(reason);
    }
  };
  const updateListing = (id: string, listing: Partial<NewListing>) =>
    action(
      () => backendCatalogService.update(id, publicationBody(listing)),
      'results.listing.updated',
      [queryKeys.listings],
    );
  const setListingStatus = (id: string, status: ListingStatus) =>
    action(
      () =>
        backendCatalogService.changeStatus(
          id,
          {
            ACTIVE: 'ACTIVA',
            PAUSED: 'PAUSADA',
            ARCHIVED: 'DADA_DE_BAJA',
          }[status] as 'ACTIVA' | 'PAUSADA' | 'DADA_DE_BAJA',
        ),
      'results.listing.updated',
      [queryKeys.listings],
    );
  const createAvailability = (id: string, startAt: string, endAt: string) =>
    action(
      () => backendCatalogService.createAvailability(id, startAt, endAt),
      'results.availability.created',
      [queryKeys.listings],
    );
  const updateAvailability = (
    id: string,
    slotId: string,
    startAt: string,
    endAt: string,
  ) =>
    action(
      () =>
        backendCatalogService.updateAvailability(id, slotId, startAt, endAt),
      'results.availability.updated',
      [queryKeys.listings],
    );
  const deleteAvailability = (id: string, slotId: string) =>
    action(
      () => backendCatalogService.deleteAvailability(id, slotId),
      'results.availability.deleted',
      [queryKeys.listings],
    );
  const createRequest = async (
    listingId: string,
    startAt: string,
    endAt: string,
    _message?: string,
  ) => {
    try {
      // Catálogo es la fuente de las condiciones: se envía su snapshot tal cual.
      const snapshot = await backendCatalogService.snapshot(
        listingId,
        startAt,
        endAt,
      );
      if (snapshot.estado !== 'ACTIVA' || !snapshot.periodo_ofrecido)
        return failure('results.request.listingUnavailable');
      const shown = listings.find((listing) => listing.id === listingId);
      if (shown && snapshotDiffers(shown, snapshot)) {
        await invalidate(queryKeys.listings);
        return failure('results.request.conditionsChanged');
      }
      await requestsService.create(listingId, startAt, endAt, {
        snapshot_id: snapshot.snapshot_id,
        snapshot_hash: snapshot.snapshot_hash,
        aceptada: true,
      });
      await invalidate(queryKeys.requests);
      return success('results.request.created');
    } catch (reason) {
      return failureFrom(reason);
    }
  };
  const cancelRequest = (id: string) =>
    action(() => requestsService.cancel(id, 'Solicitud cancelada por el solicitante.'), 'results.request.cancelled', [
      queryKeys.requests,
    ]);
  const respondRequest = (id: string, accepted: boolean) =>
    action(
      () =>
        accepted
          ? requestsService.accept(id)
          : requestsService.reject(id, 'Solicitud rechazada por el propietario.'),
      accepted ? 'results.request.accepted' : 'results.request.rejected',
      [
        queryKeys.requests,
        queryKeys.reservations,
        queryKeys.loans,
        queryKeys.notifications,
      ],
    );
  const cancelReservation = (id: string, reason: string) =>
    action(
      () => reservationsService.cancel(id, reason),
      'results.reservation.cancelled',
      [queryKeys.reservations, queryKeys.loans],
    );
  // lendup-payments-service creates a PENDIENTE transaction and a Checkout Pro preference; the
  // payment is confirmed later by the Mercado Pago webhook, so here we only send the user there.
  // Asking again while it is still pending returns the same transaction and checkout_url.
  const startCheckout = async (
    operation: () => Promise<BackendRow>,
    checkout: { loanId: string; reservationId?: string; purpose: PaymentPurpose },
  ): Promise<ActionResult> => {
    try {
      const transaction = await operation();
      const transactionId = String(transaction.id ?? '');
      if (
        transaction.estado === 'PENDIENTE' &&
        isTrustedCheckoutUrl(
          transaction.checkout_url,
          appConfig.apiGatewayUrl,
        )
      ) {
        rememberCheckout({
          ...checkout,
          transactionId,
          startedAt: new Date().toISOString(),
        });
        window.location.assign(transaction.checkout_url);
        return success('results.payment.redirecting', transactionId);
      }
      await invalidate(queryKeys.loans, queryKeys.reservations, [
        'transactions',
      ]);
      return transaction.estado === 'CONFIRMADA'
        ? success('results.payment.alreadyConfirmed', transactionId)
        : failure('results.payment.checkoutUnavailable');
    } catch (reason) {
      return failureFrom(reason);
    }
  };
  const holdGuarantee = async (reservationId: string, methodId: string) => {
    const loan = loans.find((item) => item.reservationId === reservationId);
    if (!loan) return failure();
    return startCheckout(
      () =>
        backendPaymentsService.guarantee(
          loan.id,
          methodId,
          crypto.randomUUID(),
        ),
      { loanId: loan.id, reservationId, purpose: 'GUARANTEE' },
    );
  };
  const payRental = async (reservationId: string, methodId: string) => {
    const reservation = reservations.find((item) => item.id === reservationId);
    const loan = loans.find((item) => item.reservationId === reservationId);
    if (!loan || !reservation) return failure();
    return startCheckout(
      () =>
        backendPaymentsService.pay({
          prestamo_id: loan.id,
          tipo: 'PAGO_TARIFA',
          monto: economicBreakdown(reservation.snapshot).rentalCharge,
          medio_pago_seleccionado: methodId,
          clave_idempotencia: crypto.randomUUID(),
        }),
      { loanId: loan.id, reservationId, purpose: 'RENTAL' },
    );
  };
  const payExtension = async (loanId: string, methodId: string) => {
    const loan = loans.find((item) => item.id === loanId);
    const extension = loan?.extensions.find(
      (item) => item.status === 'PAYMENT_PENDING',
    );
    if (!loan || !extension) return failure();
    return startCheckout(
      () =>
        backendPaymentsService.pay({
          prestamo_id: loan.id,
          cambio_fecha_prestamo_id: extension.id,
          tipo: 'PAGO_EXTENSION',
          monto: extension.additionalCost,
          medio_pago_seleccionado: methodId,
          clave_idempotencia: crypto.randomUUID(),
        }),
      { loanId: loan.id, purpose: 'EXTENSION' },
    );
  };
  const recordDelivery = async (
    reservationId: string,
    evidence: Evidence[],
  ) => {
    const loan = loans.find((item) => item.reservationId === reservationId);
    if (!loan) return failure();
    try {
      for (const item of evidence.filter((entry) => entry.file)) {
        await evidenceService.upload(loan.id, 'ENTREGA', item.file!, item.id);
      }
      for (const item of evidence.filter(
        (entry) => entry.type === 'NOTE' && entry.description.trim(),
      )) {
        await evidenceService.create(loan.id, {
          etapa: 'ENTREGA',
          tipo: 'OBSERVACION',
          observacion: item.description,
        });
      }
      await loansService.delivery(loan.id);
      await invalidate(queryKeys.loans);
      return success('results.delivery.recorded', loan.id);
    } catch (reason) {
      return failureFrom(reason);
    }
  };
  const confirmReceipt = (loanId: string) =>
    action(
      () => loansService.receipt(loanId),
      'results.loan.receiptConfirmed',
      [queryKeys.loans],
    );
  const proposeReschedule = (loanId: string, endAt: string) =>
    action(
      () => loansService.proposeReschedule(loanId, endAt),
      'results.reschedule.proposed',
      [queryKeys.loans, queryKeys.notifications],
    );
  const recordReturn = async (
    loanId: string,
    _early: boolean,
    notes: string,
    evidence: Evidence[],
  ) => {
    try {
      for (const item of evidence.filter((entry) => entry.file)) {
        await evidenceService.upload(loanId, 'DEVOLUCION', item.file!, item.id);
      }
      if (notes.trim()) {
        await evidenceService.create(loanId, {
          etapa: 'DEVOLUCION',
          tipo: 'OBSERVACION',
          observacion: notes,
        });
      }
      for (const item of evidence.filter(
        (entry) => entry.type === 'NOTE' && entry.description.trim(),
      )) {
        await evidenceService.create(loanId, {
          etapa: 'DEVOLUCION',
          tipo: 'OBSERVACION',
          observacion: item.description,
        });
      }
      await loansService.returnLoan(loanId);
      await invalidate(queryKeys.loans);
      return success('results.return.recorded');
    } catch (reason) {
      return failureFrom(reason);
    }
  };
  const confirmReturn = (loanId: string) =>
    action(
      () => loansService.confirmReturn(loanId),
      'results.return.confirmedCompleted',
      [queryKeys.loans],
    );
  const reportIncident = (
    loanId: string,
    type: Incident['type'],
    description: string,
    evidence: Evidence[] = [],
    photos: File[] = [],
    requestId?: string,
  ) =>
    action(
      () =>
        evidenceService.reportIncident(
          loanId,
          incidentType(type),
          description,
          evidence
            .filter((item) => item.type === 'NOTE')
            .map((item) => item.description),
          photos,
          requestId,
        ),
      'results.incident.reported',
      [queryKeys.incidents, queryKeys.loans],
    );
  const incidentAction = (id: string, operation: () => Promise<BackendRow>) =>
    action(operation, 'results.incident.updated', [
      queryKeys.incidents,
      ['incident', id],
      queryKeys.loans,
      queryKeys.notifications,
    ]);
  const submitIncidentStatement = (id: string, content: string) =>
    incidentAction(id, () => evidenceService.statement(id, content));
  const startIncidentReview = (id: string) =>
    incidentAction(id, () => evidenceService.review(id));
  const addIncidentNote = (id: string, content: string) =>
    incidentAction(id, () => evidenceService.note(id, content));
  const resolveIncident = (
    id: string,
    decision: IncidentDecision,
    amount: number,
    justification: string,
  ) => {
    const incident = incidents.find((item) => item.id === id);
    const loan = loans.find((item) => item.id === incident?.loanId);
    const previouslyCaptured = incidents
      .filter((item) => item.loanId === incident?.loanId && item.id !== id)
      .reduce((total, item) => total + (item.resolution?.amount ?? 0), 0);
    const availableGuarantee = Math.max(
      0,
      (loan?.snapshot.guaranteeAmount ?? 0) - previouslyCaptured,
    );
    return action(
      () =>
        evidenceService.resolve(id, {
          justificacion_resolucion: justification,
          decision_garantia: {
            NO_IMPACT: 'SIN_AFECTACION',
            PARTIAL: 'AFECTACION_PARCIAL',
            TOTAL: 'AFECTACION_TOTAL',
          }[decision] as
            | 'SIN_AFECTACION'
            | 'AFECTACION_PARCIAL'
            | 'AFECTACION_TOTAL',
          monto_garantia_afectado: amount,
          saldo_garantia_previsto: Math.max(0, availableGuarantee - amount),
          moneda: 'PEN',
        }),
      'results.incident.resolved',
      [
        queryKeys.incidents,
        ['incident', id],
        queryKeys.loans,
        queryKeys.notifications,
      ],
    );
  };
  const rateLoan = async (loanId: string, stars: number, comment: string) => {
    const result = await action(
      () => reputationService.rate(loanId, stars, comment),
      'results.rating.saved',
      [['reputation']],
    );
    // Reputación responde 409 si ya calificaste: se refresca para ocultar el botón.
    if (!result.ok && result.message === 'httpErrors.CONFLICT') {
      await invalidate(['reputation']);
      return failure('results.rating.alreadyRated');
    }
    return result;
  };
  const markNotification = async (id?: string) => {
    const unread = state.notifications.filter(
      (item) => !item.read && (!id || item.id === id),
    );
    await Promise.all(
      unread.map((item) => notificationsService.markRead(item.id)),
    );
    await invalidate(queryKeys.notifications);
  };

  return {
    firebaseUser,
    emailVerified,
    authReady: ready,
    state,
    hydrated: ready && (!firebaseUser || !meQuery.isLoading),
    listingsLoading: enabled && listingsQuery.isLoading,
    dataLoading:
      enabled &&
      [
        listingsQuery,
        requestsQuery,
        reservationsQuery,
        loansQuery,
        adminIncidentsQuery,
        incidentDetailQuery,
        ...transactionQueries,
      ].some((query) => query.isLoading),
    profileMissing: Boolean(firebaseUser && isMissingProfile(meQuery.error)),
    profileError: Boolean(
      firebaseUser && meQuery.isError && !isMissingProfile(meQuery.error),
    ),
    retryProfile: () => meQuery.refetch(),
    termsAvailable,
    termsDocument: termsQuery.data,
    termsLoading: termsQuery.isLoading,
    termsError: termsQuery.isError,
    retryTerms: () => termsQuery.refetch(),
    login,
    requestPasswordReset,
    logout,
    registerUser,
    requestVerification,
    updateProfile,
    acceptTerms,
    createListing,
    updateListing,
    setListingStatus,
    createAvailability,
    updateAvailability,
    deleteAvailability,
    createRequest,
    cancelRequest,
    respondRequest,
    cancelReservation,
    holdGuarantee,
    payRental,
    recordDelivery,
    confirmReceipt,
    requestExtension: unsupported,
    respondExtension: unsupported,
    payExtension,
    proposeReschedule,
    respondReschedule: unsupported,
    recordReturn,
    confirmReturn,
    incidentDetailError:
      incidentDetailQuery.isError &&
      !(
        incidentDetailQuery.error instanceof DomainError &&
        ['NOT_FOUND', 'FORBIDDEN'].includes(incidentDetailQuery.error.code)
      ),
    retryIncidentDetail: () => incidentDetailQuery.refetch(),
    incidentsLoading: adminIncidentsQuery.isLoading,
    incidentsError: adminIncidentsQuery.isError,
    retryIncidents: () => adminIncidentsQuery.refetch(),
    submitIncidentStatement,
    startIncidentReview,
    addIncidentNote,
    reportIncident,
    resolveIncident,
    rateLoan,
    markNotification,
  };
}

export function useCurrentUser() {
  const { state } = useLendUp();
  return state.users.find((user) => user.id === state.currentUserId);
}
